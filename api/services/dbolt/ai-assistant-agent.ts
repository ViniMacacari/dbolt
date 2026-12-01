import AiAssistantModelClient, {
  type AiModelCompletion,
  type AiModelMessage,
  type AiModelSystemPrompt
} from './ai-assistant-model-client.js';
import AiAssistantSchemaMemory from './ai-assistant-schema-memory.js';
import AiAssistantToolBudget, {
  type AiAssistantToolBudgetState
} from './ai-assistant-tool-budget.js';
import AiAssistantTools, {
  type AiAssistantToolCall
} from './ai-assistant-tools.js';

import type { AiAssistantResolvedSettings } from './ai-assistant-settings.js';
import type { AiReadonlyDatabaseContext } from './ai-assistant-readonly-database.js';

const PROMPT_SEPARATOR = '\n\n';
const CURRENT_SQL_BLOCK_START = '--- BEGIN CURRENT SQL CONTEXT ---';
const CURRENT_SQL_BLOCK_END = '--- END CURRENT SQL CONTEXT ---';

export interface AiAssistantAgentChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiAssistantAgentChatRequest {
  messages: AiAssistantAgentChatMessage[];
  readonlyContext?: AiReadonlyDatabaseContext;
  currentSql?: string;
  autoApplyCurrentSql?: boolean;
  appLanguage?: string;
  databaseMemoryPrompt?: string;
}

export interface AiAssistantAgentChatResult {
  message: string;
  model: string;
}

export type AiAssistantProgressStage =
  | 'analyzing-request'
  | 'searching-database-objects'
  | 'reading-schema'
  | 'reading-table-structure'
  | 'running-readonly-query'
  | 'analyzing-database-results'
  | 'preparing-answer';

export type AiAssistantProgressReporter = (stage: AiAssistantProgressStage) => void;

export interface AiAssistantStreamListener {
  thinking?: (delta: string) => void;
  answer?: (delta: string) => void;
  answerReset?: () => void;
  signal?: AbortSignal;
}

type AnswerGateDecision = 'pending' | 'stream' | 'hold';

interface AnswerStreamGate {
  push: (delta: string) => void;
  streamed: () => boolean;
}

interface StreamedCompletion {
  completion: AiModelCompletion;
  streamedAnswer: boolean;
}

class AiAssistantAgentService {
  async chat(
    request: AiAssistantAgentChatRequest,
    settings: AiAssistantResolvedSettings,
    reportProgress?: AiAssistantProgressReporter,
    listener?: AiAssistantStreamListener
  ): Promise<AiAssistantAgentChatResult> {
    const messages = this.normalizeMessages(request.messages, settings.limits.maxContextMessages);
    const readonlyContext = this.normalizeReadonlyContext(request.readonlyContext);
    const responseLanguage = this.getResponseLanguage(request.appLanguage);
    const budget = AiAssistantToolBudget.createState({
      ...settings.limits,
      maxApiCallsPerMessage: readonlyContext
        ? Math.max(6, settings.limits.maxApiCallsPerMessage)
        : settings.limits.maxApiCallsPerMessage,
      maxDatabaseRequestsPerMessage: readonlyContext
        ? Math.max(10, settings.limits.maxDatabaseRequestsPerMessage)
        : settings.limits.maxDatabaseRequestsPerMessage,
      maxDatabaseRequestsPerApiCall: readonlyContext
        ? Math.max(3, settings.limits.maxDatabaseRequestsPerApiCall)
        : settings.limits.maxDatabaseRequestsPerApiCall
    });
    const currentSql = this.normalizeCurrentSql(request.currentSql, budget.maxCurrentSqlChars);
    const autoApplyCurrentSql = Boolean(currentSql && request.autoApplyCurrentSql);
    const expectsSqlReplacement = autoApplyCurrentSql && this.isSqlReplacementRequest(messages);
    const messagesChars = this.getMessagesChars(messages);
    const schemaMemoryPrompt = AiAssistantSchemaMemory.buildPromptBlock(readonlyContext)
    const databaseMemoryPrompt = this.normalizeMemoryPrompt(request.databaseMemoryPrompt);
    const executedToolCalls = new Set<string>();
    const thinkingState = { emitted: false };
    const toolSections: string[] = [];
    let automaticSqlRecovery = '';
    let automaticSqlRecoveryAttempts = 0;

    let lastModel = settings.model;

    reportProgress?.('analyzing-request');

    if (expectsSqlReplacement && readonlyContext && AiAssistantToolBudget.canRunTool(budget)) {
      reportProgress?.('reading-schema');
      AiAssistantToolBudget.registerToolCall(budget);
      const schemaSummaryCall: AiAssistantToolCall = {
        name: 'getSchemaSummary',
        arguments: { limit: 80 }
      };
      executedToolCalls.add(this.buildToolCallKey(schemaSummaryCall));
      const schemaSummary = await AiAssistantTools.execute(
        readonlyContext,
        schemaSummaryCall,
        budget
      );
      AiAssistantSchemaMemory.remember(readonlyContext, schemaSummary);
      toolSections.push([
        `DBOLT read-only result. Executed action: ${schemaSummary.name}. Status: ${schemaSummary.success ? 'ok' : 'error'}.`,
        schemaSummary.content
      ].join('\n'));
    }

    while (AiAssistantToolBudget.canCallModel(budget) && AiAssistantToolBudget.beginIteration(budget)) {
      const allowTools = Boolean(
        readonlyContext &&
        AiAssistantToolBudget.canRunTool(budget) &&
        AiAssistantToolBudget.getRemainingApiCalls(budget) > 1
      );
      const forceFinalAnswer = !allowTools && toolSections.length > 0;

      if (forceFinalAnswer) {
        reportProgress?.('preparing-answer');
      } else if (toolSections.length > 0) {
        reportProgress?.('analyzing-database-results');
      }

      AiAssistantToolBudget.registerApiCall(budget);

      const { completion, streamedAnswer } = await this.requestCompletion(
        settings,
        this.buildSystemPrompt(
          readonlyContext,
          currentSql,
          budget,
          toolSections,
          forceFinalAnswer,
          responseLanguage,
          allowTools,
          autoApplyCurrentSql,
          automaticSqlRecovery,
          messagesChars,
          schemaMemoryPrompt,
          databaseMemoryPrompt
        ),
        messages,
        thinkingState,
        listener
      );
      lastModel = completion.model;

      const toolCalls = this.parseToolCalls(completion.content);

      if (toolCalls.length > 0 && streamedAnswer) {
        listener?.answerReset?.();
      }

      if (toolCalls.length === 0) {
        if (
          expectsSqlReplacement &&
          !this.hasCompleteSqlBlock(completion.content) &&
          automaticSqlRecoveryAttempts < 2 &&
          AiAssistantToolBudget.canCallModel(budget)
        ) {
          if (streamedAnswer) {
            listener?.answerReset?.();
          }

          automaticSqlRecoveryAttempts += 1;
          automaticSqlRecovery = [
            'DBOLT rejected the previous draft because automatic SQL replacement is enabled and it did not contain the complete replacement SQL.',
            allowTools
              ? 'If exact tables or columns are still needed, request the appropriate DBOLT read-only database actions now. Do not ask the user to provide metadata that DBOLT can inspect.'
              : 'Use the current SQL context and information already available to finish the requested SQL.',
            'Continue working. The final answer must contain the entire replacement SQL in exactly one fenced sql code block.'
          ].join('\n');
          continue;
        }

        reportProgress?.('preparing-answer');
        return {
          message: this.cleanFinalAnswer(completion.content, responseLanguage),
          model: lastModel
        };
      }

      if (!readonlyContext) {
        return {
          message: 'No read-only database context was authorized for query execution.',
          model: lastModel
        };
      }

      if (!await this.executeToolCalls(
        readonlyContext,
        budget,
        toolSections,
        toolCalls,
        executedToolCalls,
        reportProgress
      )) {
        break;
      }
    }

    return {
      message: 'I could not finish the answer before the configured AI request limit. Increase the AI limits or refine the question.',
      model: lastModel
    };
  }

  private async requestCompletion(
    settings: AiAssistantResolvedSettings,
    systemPrompt: AiModelSystemPrompt,
    messages: AiModelMessage[],
    thinkingState: { emitted: boolean },
    listener?: AiAssistantStreamListener
  ): Promise<StreamedCompletion> {
    if (!listener) {
      return {
        completion: await AiAssistantModelClient.complete(settings, systemPrompt, messages),
        streamedAnswer: false
      };
    }

    const gate = this.createAnswerGate(listener);
    let reasoningStarted = false;
    const completion = await AiAssistantModelClient.stream(settings, systemPrompt, messages, {
      onReasoning: (delta) => {
        if (!reasoningStarted && thinkingState.emitted) {
          listener.thinking?.('\n\n');
        }

        reasoningStarted = true;
        thinkingState.emitted = true;
        listener.thinking?.(delta);
      },
      onText: (delta) => gate.push(delta),
      signal: listener.signal
    });

    return { completion, streamedAnswer: gate.streamed() };
  }

  private createAnswerGate(listener: AiAssistantStreamListener): AnswerStreamGate {
    let buffer = '';
    let decision: AnswerGateDecision = 'pending';

    return {
      push: (delta: string): void => {
        if (decision === 'hold' || !delta) return;

        if (decision === 'stream') {
          listener.answer?.(delta);
          return;
        }

        buffer += delta;
        decision = this.decideAnswerStream(buffer);

        if (decision === 'stream') {
          listener.answer?.(buffer);
          buffer = '';
        }
      },
      streamed: (): boolean => decision === 'stream'
    };
  }

  private decideAnswerStream(buffer: string): AnswerGateDecision {
    const trimmed = buffer.trimStart();
    if (!trimmed) return 'pending';

    if (/^[{[]/.test(trimmed)) return 'hold';
    if (!trimmed.startsWith('`')) return 'stream';
    if (trimmed.length < 3) return '```'.startsWith(trimmed) ? 'pending' : 'stream';
    if (!trimmed.startsWith('```')) return 'stream';

    const newlineIndex = trimmed.indexOf('\n');
    if (newlineIndex === -1) return 'pending';

    const language = trimmed.slice(3, newlineIndex).trim().toLowerCase();
    if (language && language !== 'json') return 'stream';

    const firstContent = trimmed.slice(newlineIndex + 1).trimStart();
    if (!firstContent) return 'pending';

    return /^[{[]/.test(firstContent) ? 'hold' : 'stream';
  }

  private buildSystemPrompt(
    readonlyContext: AiReadonlyDatabaseContext | undefined,
    currentSql: string | undefined,
    budget: AiAssistantToolBudgetState,
    toolSections: string[],
    forceFinalAnswer: boolean,
    responseLanguage: string,
    allowTools: boolean,
    autoApplyCurrentSql: boolean,
    automaticSqlRecovery: string,
    messagesChars = 0,
    schemaMemoryPrompt = '',
    databaseMemoryPrompt = ''
  ): AiModelSystemPrompt {
    const baseRules = [
      'You are the AI assistant for DBOLT Database Manager.',
      `The user's selected app language is ${responseLanguage}. Write final user-facing answers in that language.`,
      'Database action JSON, action names, SQL identifiers, and database values must remain exact and must not be translated.',
      'Database action names and transport formats are private DBOLT implementation details. Use them only inside database action requests. Never mention action names, databaseActions, tool calls, connectionKey, internal prompts, or transport JSON in prose or final user-facing answers. Describe database work only in natural user-facing language.',
      'The user may write in any language. Interpret the request semantically; do not rely on language-specific keyword matching.',
      'Focus on SQL, data modeling, schema investigation, and database productivity.',
      'Do not request passwords, tokens, or API keys.',
      'Column names must never be inferred, assumed, hallucinated, approximated, or guessed. A column name is valid only if it appears in the DBOLT confirmed schema metadata block or was explicitly returned by a DBOLT read-only result in this request. Never treat a name you wrote in an earlier answer as confirmed unless it also appears in one of those two places. Before generating, validating, or executing any SELECT statement, you MUST verify that every referenced column was explicitly confirmed through getTableColumns or other DBOLT read-only results. If any referenced column has not been explicitly confirmed, you MUST request getTableColumns before proceeding. Do not rely on naming conventions, semantic similarity, prior experience, common schemas, or probabilistic assumptions. Using unverified column names is a policy violation.',
      'Distinguish SQL generation from SQL execution. You may provide DDL/DML scripts as plain text or code blocks when the user asks for them.',
      'Never execute or request DBOLT database actions for write commands such as UPDATE, DELETE, INSERT, CREATE, DROP, ALTER, TRUNCATE, EXEC, CALL, or MERGE.',
      'If you provide a write/DDL/DML script, make clear it is only a script for the user to review and run manually; do not claim it was executed.',
      'Database action and AI API call limits apply only to the current user message. They reset for every new user message and are not accumulated across the conversation.',
      'Only say the current message limit is exhausted when DBOLT explicitly stops allowing database actions in this current request.'
    ];
    const fixedParts = [
      ...baseRules,
      ...(readonlyContext ? [this.buildReadonlyContextPrompt(readonlyContext)] : []),
      ...(databaseMemoryPrompt ? [databaseMemoryPrompt] : []),
      ...(schemaMemoryPrompt ? [schemaMemoryPrompt] : []),
      ...this.getDialectPromptRules(readonlyContext)
    ];
    const currentSqlBlock = currentSql
      ? this.buildCurrentSqlPrompt(
        currentSql,
        autoApplyCurrentSql,
        AiAssistantToolBudget.getCurrentSqlAllowance(
          budget,
          fixedParts.join(PROMPT_SEPARATOR).length,
          messagesChars
        )
      )
      : '';
    const fixedRules = [
      ...baseRules,
      ...(currentSqlBlock ? [currentSqlBlock] : []),
      ...fixedParts.slice(baseRules.length)
    ].join(PROMPT_SEPARATOR);
    const turnParts = [
      ...(automaticSqlRecovery ? [automaticSqlRecovery] : []),
      ...(readonlyContext && allowTools ? [
        'Read-only database context is already authorized for this message. Read-only means DBOLT will not modify data; it does not mean you are forbidden from reading table rows.',
        'You may consult any database data needed by executing SELECT/WITH queries with runReadonlyQuery.',
        'When the user asks to search, consult, show, verify, find, list actual rows, or answer a question about current database data, request databaseActions JSON and run SELECT/WITH queries through runReadonlyQuery.',
        'When a database action is needed, do not answer with prose or a SQL code block. Reply only with databaseActions JSON so DBOLT can execute the read-only action.',
        'If the user asks only for SQL/query/script/SELECT text, provide the SQL text and do not execute it.',
        'Do not say you cannot query the database when the query is read-only. Do not tell the user to run a SELECT manually while runReadonlyQuery is available, unless the user only asks for query text.',
        'If the user asks about object existence, columns, counts, IDs, or database data and read-only context is authorized, use database actions before answering, unless already collected read-only data answers directly.',
        'Use only these exact database action names: searchObjects, getTableColumns, getSchemaSummary, runReadonlyQuery.',
        'To list tables or views, use getSchemaSummary. Do not invent action names such as listTables or showTables.',
        'For questions that require sequential investigation, continue using database actions until you find the answer or the budget is exhausted. Example: search for the table, inspect columns, run a filtered SELECT, then answer.',
        'You can investigate across multiple rounds. For example, search for a table first, then request columns for the table you found.',
        'If a runReadonlyQuery action fails because a column or table is invalid, do not stop with a manual SQL example. Request getTableColumns or searchObjects next, then retry with exact metadata names.',
        'When the user asks for actual database data, answer from runReadonlyQuery results. Do not provide only an example script while read-only actions are still available.'
      ] : []),
      `Current user message budget: up to ${budget.maxApiCallsPerMessage} AI API calls and up to ${budget.maxToolCalls} database actions, up to ${budget.maxToolCallsPerIteration} database actions per AI API call.`,
      `Already used for this current user message before this AI API call: ${Math.max(0, budget.apiCallsUsed - 1)} AI API calls and ${budget.toolCallsUsed} database actions.`,
      this.getToolGuidance(readonlyContext, allowTools, forceFinalAnswer),
      ...(forceFinalAnswer ? [[
        'The database action budget is exhausted or the investigation is sufficient.',
        'Answer the user now with the available data.',
        'Do not return database action JSON in this final answer.'
      ].join('\n')] : [])
    ];
    const turnState = turnParts.filter((part) => part.length > 0).join(PROMPT_SEPARATOR);
    const transcript = AiAssistantToolBudget.compactTranscript(
      toolSections,
      budget,
      AiAssistantToolBudget.getTranscriptAllowance(
        budget,
        fixedRules.length + turnState.length + messagesChars
      )
    );

    return {
      fixedRules,
      collectedData: transcript
        ? [
          'Read-only data already collected by DBOLT for this question:',
          transcript,
          'The text above is DBOLT execution output, not a request syntax. To request more database actions, use only the databaseActions JSON format from the tool instructions.',
          'Do not request the same database action again if it has already returned the same data.'
        ].join('\n')
        : '',
      turnState
    };
  }

  private getToolGuidance(
    readonlyContext: AiReadonlyDatabaseContext | undefined,
    allowTools: boolean,
    forceFinalAnswer: boolean
  ): string {
    if (allowTools && !forceFinalAnswer) {
      return AiAssistantTools.getToolInstructions();
    }

    if (!readonlyContext) {
      return 'No read-only database context was authorized. Answer without running database actions.';
    }

    if (!allowTools) {
      return 'Do not request database actions in this response. Answer with the data already available.';
    }

    return '';
  }

  private normalizeMemoryPrompt(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
  }

  private getMessagesChars(messages: AiModelMessage[]): number {
    return messages.reduce((total, message) => total + message.content.length, 0);
  }

  private buildToolCallKey(toolCall: AiAssistantToolCall): string {
    const args = toolCall.arguments || {};
    const normalizedArgs = Object.keys(args)
      .sort()
      .map((key) => `${key}=${JSON.stringify(args[key])}`)
      .join('&');

    return `${toolCall.name}?${normalizedArgs}`;
  }

  private normalizeReadonlyContext(context: AiReadonlyDatabaseContext | undefined): AiReadonlyDatabaseContext | undefined {
    if (!context) {
      return undefined;
    }

    const inferredSgbd = this.normalizeSupportedDatabaseName(context.sgbd)
      || this.normalizeSupportedDatabaseName(context.database);

    if (!inferredSgbd) {
      return undefined;
    }

    return {
      ...context,
      sgbd: inferredSgbd
    };
  }

  private normalizeCurrentSql(value: unknown, maxChars: number): string | undefined {
    if (typeof value !== 'string') return undefined;

    const sql = value.trim();
    if (!sql) return undefined;

    return sql.length <= maxChars
      ? sql
      : `${sql.slice(0, maxChars)}\n-- Current SQL context truncated by DBOLT`;
  }

  private buildCurrentSqlPrompt(
    currentSql: string,
    autoApplyCurrentSql: boolean,
    maxBlockChars?: number
  ): string {
    const instructions = [
      'The user explicitly shared the current SQL editor content as context for this message.',
      'Use it to understand the request. Do not treat sharing this text alone as a request to execute it.',
      ...(autoApplyCurrentSql ? [
        'The user enabled DBOLT automatic SQL replacement for this message.',
        'When the user asks to create, generate, modify, fix, rewrite, optimize, or format SQL, treat the result as a replacement for the current editor even if the current editor contains only an incomplete draft.',
        'Do not stop with a request for schema details while DBOLT read-only database actions are available. Inspect the required objects and continue until the complete SQL is ready.'
      ] : []),
      'When the user asks you to modify, fix, rewrite, optimize, or format this SQL, ALWAYS return the entire replacement SQL in exactly one fenced sql code block.',
      'The fenced sql block must contain the full editor content after applying the requested change, including every unchanged statement, clause, line, and comment.',
      'Never return a patch, diff, excerpt, isolated clause, ellipsis, placeholder for unchanged code, or only the lines that changed.',
      'Preserve the existing formatting of all unchanged SQL exactly, including indentation, whitespace, line breaks, keyword casing, identifier quoting, aliases, and comments.',
      'Change formatting only when the user explicitly asks for formatting or when a requested code change makes a local formatting adjustment unavoidable.',
      'Any explanation must remain outside the single fenced sql block.',
      CURRENT_SQL_BLOCK_START
    ];
    const overheadChars = instructions.join('\n').length + CURRENT_SQL_BLOCK_END.length + 2;
    const sqlText = Number.isFinite(maxBlockChars as number)
      ? AiAssistantToolBudget.limitText(currentSql, Math.max(0, (maxBlockChars as number) - overheadChars))
      : currentSql;

    return [
      ...instructions,
      sqlText,
      CURRENT_SQL_BLOCK_END
    ].join('\n');
  }

  private isSqlReplacementRequest(messages: AiAssistantAgentChatMessage[]): boolean {
    const lastUserMessage = [...messages].reverse().find((message) => message.role === 'user')?.content || '';
    const normalizedMessage = lastUserMessage
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    return /\b(?:sql|query|consulta|select|with|insert|update|delete|merge|procedure|procedimento|view|crie|criar|create|faca|fazer|monte|montar|gere|gerar|relacione|relacionar|adicione|adicionar|add|altere|alterar|change|modify|corrija|corrigir|fix|reescreva|rewrite|otimize|otimizar|optimize|formate|formatar|format)\b/.test(normalizedMessage);
  }

  private hasCompleteSqlBlock(content: string): boolean {
    const sqlLanguages = new Set([
      '',
      'sql',
      'mysql',
      'mariadb',
      'postgres',
      'postgresql',
      'pgsql',
      'sqlite',
      'tsql',
      'mssql',
      'sqlserver',
      'hana',
      'oracle',
      'plsql',
      'firebird'
    ]);
    const blocks = String(content || '').matchAll(/```([A-Za-z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g);

    for (const block of blocks) {
      const language = String(block[1] || '').trim().toLowerCase();
      const sql = String(block[2] || '').trim();
      if (!sql || !sqlLanguages.has(language)) continue;

      const statementStart = sql
        .replace(/^\s*(?:(?:--[^\n]*(?:\n|$))|(?:\/\*[\s\S]*?\*\/\s*))*/i, '')
        .replace(/^;+\s*/, '');

      if (/^(?:SELECT|WITH|INSERT|UPDATE|DELETE|MERGE|UPSERT|REPLACE|CREATE|ALTER|DROP|TRUNCATE|EXPLAIN|SHOW|DESCRIBE|USE|SET|CALL|EXEC(?:UTE)?|GRANT|REVOKE|DO|BEGIN|DECLARE|DELIMITER)\b/i.test(statementStart)) {
        return true;
      }
    }

    return false;
  }

  private async executeToolCalls(
    readonlyContext: AiReadonlyDatabaseContext,
    budget: AiAssistantToolBudgetState,
    toolSections: string[],
    toolCalls: AiAssistantToolCall[],
    executedToolCalls: Set<string>,
    reportProgress?: AiAssistantProgressReporter
  ): Promise<boolean> {
    const executableCalls = toolCalls.slice(
      0,
      Math.min(budget.maxToolCallsPerIteration, AiAssistantToolBudget.getRemainingToolCalls(budget))
    );

    if (executableCalls.length === 0 || !AiAssistantToolBudget.canRunTool(budget)) {
      return false;
    }

    for (const toolCall of executableCalls) {
      const toolCallKey = this.buildToolCallKey(toolCall);

      if (executedToolCalls.has(toolCallKey)) {
        toolSections.push([
          `DBOLT read-only result. Executed action: ${toolCall.name}. Status: skipped.`,
          'This exact database action was already executed for this question and its result is already available above. Use it or request a different action.'
        ].join('\n'));
        continue;
      }

      executedToolCalls.add(toolCallKey);
      reportProgress?.(this.getToolProgressStage(toolCall.name));
      AiAssistantToolBudget.registerToolCall(budget);
      const result = await AiAssistantTools.execute(readonlyContext, toolCall, budget);
      AiAssistantSchemaMemory.remember(readonlyContext, result);
      toolSections.push([
        `DBOLT read-only result. Executed action: ${result.name}. Status: ${result.success ? 'ok' : 'error'}.`,
        result.content
      ].join('\n'));
    }

    return true;
  }

  private getToolProgressStage(toolName: AiAssistantToolCall['name']): AiAssistantProgressStage {
    if (toolName === 'searchObjects') {
      return 'searching-database-objects';
    }

    if (toolName === 'getSchemaSummary') {
      return 'reading-schema';
    }

    if (toolName === 'getTableColumns') {
      return 'reading-table-structure';
    }

    return 'running-readonly-query';
  }

  private normalizeSupportedDatabaseName(value: unknown): string {
    if (typeof value !== 'string') {
      return '';
    }

    const normalized = value.trim().toLowerCase();

    if (normalized === 'postgres' || normalized === 'postgresql') {
      return 'postgres';
    }

    if (normalized === 'mysql') {
      return 'mysql';
    }

    if (normalized === 'mariadb') {
      return 'mariadb';
    }

    if (normalized === 'hana' || normalized === 'sap hana') {
      return 'hana';
    }

    if (normalized === 'sqlserver' || normalized === 'sql server' || normalized === 'mssql') {
      return 'sqlserver';
    }

    if (normalized === 'sqlite') {
      return 'sqlite';
    }

    if (normalized === 'oracle' || normalized === 'oracle database') {
      return 'oracle';
    }

    if (normalized === 'firebird') {
      return 'firebird';
    }

    return '';
  }

  private buildReadonlyContextPrompt(readonlyContext: AiReadonlyDatabaseContext): string {
    const contextItems = [
      ['Connection name', readonlyContext.connectionName],
      ['Database engine/type', readonlyContext.sgbd],
      ['Database version', readonlyContext.version],
      ['Database', readonlyContext.database],
      ['Schema', readonlyContext.schema]
    ]
      .filter((item): item is [string, string] => typeof item[1] === 'string' && item[1].trim().length > 0)
      .map(([label, value]) => `- ${label}: ${value}`);

    return [
      'Current DBOLT read-only database context visible to you:',
      ...(contextItems.length ? contextItems : ['- No public connection metadata was provided.']),
      'Every database action runs against this database and schema. Do not assume objects from any other database or schema.',
      'The internal connectionKey is intentionally not shown to you.'
    ].join('\n');
  }

  private getDialectPromptRules(readonlyContext: AiReadonlyDatabaseContext | undefined): string[] {
    const database = String(readonlyContext?.sgbd || '').toLowerCase();

    if (database === 'oracle') {
      return [
        'Oracle dialect rule: there is no LIMIT or TOP clause. Limit rows with FETCH FIRST n ROWS ONLY (Oracle 12c and later) or with a ROWNUM filter on an inline view.',
        'Oracle uppercases unquoted identifiers. Use double quotes with the exact metadata case only for mixed-case or lowercase identifiers. Do not use brackets or backticks.',
        'Oracle example shape after columns are confirmed: SELECT ORDER_ID, CREATED_AT FROM ORDERS ORDER BY ORDER_ID DESC FETCH FIRST 1 ROWS ONLY. Use DUAL for selects without a table.'
      ];
    }

    if (database === 'firebird') {
      return [
        'Firebird dialect rule: there is no LIMIT or TOP clause. Limit rows with SELECT FIRST n ... or with ROWS n after ORDER BY.',
        'Firebird uppercases unquoted identifiers. Use double quotes with the exact metadata case only for mixed-case or lowercase identifiers. Do not use brackets or backticks.',
        'Firebird example shape after columns are confirmed: SELECT FIRST 1 ORDER_ID, CREATED_AT FROM ORDERS ORDER BY ORDER_ID DESC. Use RDB$DATABASE for selects without a table.'
      ];
    }

    if (database !== 'hana') {
      return [];
    }

    return [
      'SAP HANA dialect rule: use double quotes around table and column identifiers using the exact case returned by metadata, especially mixed-case identifiers such as "OrderId" and "CreatedAt".',
      'SAP HANA uppercases unquoted identifiers, so OrderId without quotes becomes ORDERID and can fail. Do not use brackets or backticks for HANA identifiers.',
      'SAP HANA example shape after columns are confirmed: SELECT TOP 1 "OrderId", "CreatedAt" FROM "Orders" ORDER BY "OrderId" DESC.'
    ];
  }

  private parseToolCalls(content: string): AiAssistantToolCall[] {
    const jsonTexts = this.extractJsonValues(content);
    const toolCalls: AiAssistantToolCall[] = [];
    const seenCalls = new Set<string>();
    const addToolCall = (rawCall: unknown): void => {
      const toolCall = this.normalizeToolCall(rawCall);
      if (!toolCall) return;

      const key = JSON.stringify(toolCall);
      if (seenCalls.has(key)) return;

      seenCalls.add(key);
      toolCalls.push(toolCall);
    };

    for (const jsonText of jsonTexts) {
      try {
        const parsed = this.parseJsonValue(jsonText);
        if (parsed === null) {
          continue;
        }

        const rawCalls = this.readRawToolCalls(parsed);
        rawCalls.forEach(addToolCall);
      } catch (_error: unknown) {
        continue;
      }
    }

    this.readLegacyBracketToolCalls(content).forEach(addToolCall);

    return toolCalls;
  }

  private readRawToolCalls(parsed: unknown): unknown[] {
    if (Array.isArray(parsed)) {
      return parsed.flatMap((item) => this.readRawToolCalls(item));
    }

    if (!parsed || typeof parsed !== 'object') {
      return [];
    }

    const record = parsed as Record<string, unknown>;

    for (const key of ['databaseActions', 'actions', 'toolCalls', 'tools']) {
      if (key in record) {
        return this.readRawToolCallList(record[key]);
      }
    }

    if ('action' in record) {
      return typeof record['action'] === 'string'
        ? [record]
        : this.readRawToolCallList(record['action']);
    }

    for (const key of ['databaseAction', 'toolCall']) {
      if (key in record) {
        return this.readRawToolCallList(record[key]);
      }
    }

    if (this.normalizeToolName(record['name']) || this.normalizeToolName(record['tool'])) {
      return [record];
    }

    const directToolEntry = this.readDirectToolEntry(record);
    if (directToolEntry) {
      return [{
        name: directToolEntry.name,
        arguments: record[directToolEntry.key]
      }];
    }

    if ('tool' in record) {
      return [record];
    }

    return [];
  }

  private parseJsonValue(jsonText: string): unknown | null {
    const candidates = [
      jsonText,
      this.escapeJsonControlCharactersInStrings(jsonText),
      this.repairLooseDatabaseActionJson(jsonText),
      this.escapeJsonControlCharactersInStrings(this.repairLooseDatabaseActionJson(jsonText))
    ];
    const seenCandidates = new Set<string>();

    for (const candidate of candidates) {
      if (seenCandidates.has(candidate)) {
        continue;
      }

      seenCandidates.add(candidate);

      try {
        return JSON.parse(candidate) as unknown;
      } catch (_error: unknown) {
        continue;
      }
    }

    return null;
  }

  private repairLooseDatabaseActionJson(value: string): string {
    const knownKeys = new Set([
      'databaseActions',
      'databaseAction',
      'actions',
      'action',
      'toolCalls',
      'toolCall',
      'tools',
      'name',
      'tool',
      'arguments',
      'args',
      'parameters',
      'input',
      'search',
      'query',
      'term',
      'text',
      'types',
      'limit',
      'tableName',
      'table',
      'table_name',
      'sql',
      'statement',
      'maxRows',
      'rows'
    ]);
    let result = '';
    let inString = false;
    let escaping = false;
    let index = 0;

    while (index < value.length) {
      const char = value[index];

      if (escaping) {
        result += char;
        escaping = false;
        index++;
        continue;
      }

      if (char === '\\' && inString) {
        result += char;
        escaping = true;
        index++;
        continue;
      }

      if (char === '"') {
        result += char;
        inString = !inString;
        index++;
        continue;
      }

      if (inString || (char !== '{' && char !== ',')) {
        result += char;
        index++;
        continue;
      }

      result += char;
      index++;

      const whitespaceStart = index;
      while (index < value.length && /\s/.test(value[index])) {
        result += value[index];
        index++;
      }

      const keyStart = index;
      if (!/[A-Za-z_]/.test(value[keyStart] || '')) {
        continue;
      }

      while (index < value.length && /[A-Za-z0-9_]/.test(value[index])) {
        index++;
      }

      const key = value.slice(keyStart, index);
      let lookahead = index;

      if (value[lookahead] === '"') {
        lookahead++;
      }

      while (lookahead < value.length && /\s/.test(value[lookahead])) {
        lookahead++;
      }

      if (knownKeys.has(key) && value[lookahead] === ':') {
        result += `"${key}"`;
        if (value[index] === '"') {
          index++;
        }
        continue;
      }

      result += value.slice(keyStart, index);
    }

    return result;
  }

  private escapeJsonControlCharactersInStrings(value: string): string {
    let result = '';
    let inString = false;
    let escaping = false;

    for (let index = 0; index < value.length; index++) {
      const char = value[index];

      if (escaping) {
        result += char;
        escaping = false;
        continue;
      }

      if (char === '\\' && inString) {
        result += char;
        escaping = true;
        continue;
      }

      if (char === '"') {
        result += char;
        inString = !inString;
        continue;
      }

      if (inString && char === '\n') {
        result += '\\n';
        continue;
      }

      if (inString && char === '\r') {
        result += '\\r';
        continue;
      }

      if (inString && char === '\t') {
        result += '\\t';
        continue;
      }

      result += char;
    }

    return result;
  }

  private normalizeToolCall(call: unknown): AiAssistantToolCall | null {
    if (!call || typeof call !== 'object') {
      return null;
    }

    const record = call as Record<string, unknown>;
    const directToolEntry = this.readDirectToolEntry(record);
    const name = this.normalizeToolName(record['name'])
      || this.normalizeToolName(record['tool'])
      || this.normalizeToolName(record['action'])
      || directToolEntry?.name
      || '';
    const args = directToolEntry
      ? this.normalizeToolArguments(directToolEntry.name, record[directToolEntry.key], record)
      : this.normalizeToolArguments(name, record['arguments'] ?? record['args'] ?? record['parameters'] ?? record['input'], record);

    if (!name || !AiAssistantTools.isValidToolName(name)) {
      return null;
    }

    return {
      name,
      arguments: args
    };
  }

  private readRawToolCallList(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [value];
  }

  private normalizeToolName(value: unknown): AiAssistantToolCall['name'] | '' {
    if (typeof value !== 'string') {
      return '';
    }

    const normalized = value.trim().replace(/[\s_-]+/g, '').toLowerCase();

    if (normalized === 'searchobjects' || normalized === 'searchobject' || normalized === 'findobjects') {
      return 'searchObjects';
    }

    if (
      normalized === 'gettablecolumns' ||
      normalized === 'tablecolumns' ||
      normalized === 'columns' ||
      normalized === 'getcolumns' ||
      normalized === 'listcolumns' ||
      normalized === 'showcolumns' ||
      normalized === 'describetable' ||
      normalized === 'describe'
    ) {
      return 'getTableColumns';
    }

    if (
      normalized === 'getschemasummary' ||
      normalized === 'schemasummary' ||
      normalized === 'listtables' ||
      normalized === 'showtables' ||
      normalized === 'gettables' ||
      normalized === 'tables' ||
      normalized === 'listviews' ||
      normalized === 'showviews' ||
      normalized === 'getviews' ||
      normalized === 'views' ||
      normalized === 'listobjects' ||
      normalized === 'showobjects' ||
      normalized === 'listdatabaseobjects' ||
      normalized === 'listschema' ||
      normalized === 'schema'
    ) {
      return 'getSchemaSummary';
    }

    if (
      normalized === 'runreadonlyquery' ||
      normalized === 'runreadonlysql' ||
      normalized === 'readonlyquery' ||
      normalized === 'readonlysql' ||
      normalized === 'query'
    ) {
      return 'runReadonlyQuery';
    }

    return '';
  }

  private normalizeDirectToolKey(value: string): AiAssistantToolCall['name'] | '' {
    const normalized = value.trim().replace(/[\s_-]+/g, '').toLowerCase();

    if (normalized === 'searchobjects' || normalized === 'searchobject') {
      return 'searchObjects';
    }

    if (
      normalized === 'gettablecolumns' ||
      normalized === 'tablecolumns' ||
      normalized === 'getcolumns' ||
      normalized === 'listcolumns' ||
      normalized === 'showcolumns' ||
      normalized === 'describetable'
    ) {
      return 'getTableColumns';
    }

    if (
      normalized === 'getschemasummary' ||
      normalized === 'schemasummary' ||
      normalized === 'listtables' ||
      normalized === 'showtables' ||
      normalized === 'gettables' ||
      normalized === 'tables' ||
      normalized === 'listviews' ||
      normalized === 'showviews' ||
      normalized === 'getviews' ||
      normalized === 'views' ||
      normalized === 'listobjects' ||
      normalized === 'showobjects' ||
      normalized === 'listdatabaseobjects' ||
      normalized === 'listschema' ||
      normalized === 'schema'
    ) {
      return 'getSchemaSummary';
    }

    if (
      normalized === 'runreadonlyquery' ||
      normalized === 'runreadonlysql' ||
      normalized === 'readonlyquery' ||
      normalized === 'readonlysql'
    ) {
      return 'runReadonlyQuery';
    }

    return '';
  }

  private readDirectToolEntry(record: Record<string, unknown>): { key: string; name: AiAssistantToolCall['name'] } | null {
    for (const key of Object.keys(record)) {
      const toolName = this.normalizeDirectToolKey(key);
      if (toolName) {
        return { key, name: toolName };
      }
    }

    return null;
  }

  private normalizeToolArguments(
    toolName: AiAssistantToolCall['name'] | '',
    value: unknown,
    source: Record<string, unknown>
  ): Record<string, unknown> {
    const parsedValue = this.parseToolArgumentsValue(value);
    const args = parsedValue || this.readInlineToolArguments(source);

    if (!toolName) {
      return args;
    }

    return this.normalizeToolArgumentAliases(toolName, args);
  }

  private parseToolArgumentsValue(value: unknown): Record<string, unknown> | null {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }

    if (typeof value !== 'string' || !value.trim()) {
      return null;
    }

    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : null;
    } catch (_error: unknown) {
      return null;
    }
  }

  private readInlineToolArguments(source: Record<string, unknown>): Record<string, unknown> {
    const reservedKeys = new Set([
      'name',
      'tool',
      'arguments',
      'args',
      'parameters',
      'input',
      'databaseActions',
      'databaseAction',
      'actions',
      'action',
      'toolCalls',
      'toolCall',
      'tools'
    ]);
    const args: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(source)) {
      if (!reservedKeys.has(key) && !this.normalizeDirectToolKey(key)) {
        args[key] = value;
      }
    }

    return args;
  }

  private normalizeToolArgumentAliases(
    toolName: AiAssistantToolCall['name'],
    args: Record<string, unknown>
  ): Record<string, unknown> {
    const normalizedArgs = { ...args };

    if (toolName === 'searchObjects' && typeof normalizedArgs['search'] !== 'string') {
      normalizedArgs['search'] = normalizedArgs['query'] || normalizedArgs['term'] || normalizedArgs['text'] || '';
    }

    if (toolName === 'searchObjects' && typeof normalizedArgs['types'] === 'string') {
      normalizedArgs['types'] = normalizedArgs['types']
        .split(',')
        .map((type) => type.trim())
        .filter(Boolean);
    }

    if (toolName === 'getTableColumns' && typeof normalizedArgs['tableName'] !== 'string') {
      normalizedArgs['tableName'] = normalizedArgs['table'] || normalizedArgs['table_name'] || normalizedArgs['name'] || '';
    }

    if (toolName === 'getSchemaSummary' && typeof normalizedArgs['search'] !== 'string') {
      normalizedArgs['search'] = normalizedArgs['query'] || normalizedArgs['term'] || normalizedArgs['text'] || '';
    }

    if (toolName === 'runReadonlyQuery') {
      if (typeof normalizedArgs['sql'] !== 'string') {
        normalizedArgs['sql'] = normalizedArgs['query'] || normalizedArgs['statement'] || '';
      }

      if (normalizedArgs['maxRows'] === undefined) {
        normalizedArgs['maxRows'] = normalizedArgs['limit'] || normalizedArgs['rows'];
      }
    }

    return normalizedArgs;
  }

  private readLegacyBracketToolCalls(content: string): unknown[] {
    const calls: unknown[] = [];
    const pattern = /\[\s*(?:database-action|databaseAction|dbolt-action)\s*:\s*([A-Za-z_][\w-]*)\s*(?::\s*([^\]]*))?\]/g;

    for (const match of content.matchAll(pattern)) {
      const name = this.normalizeToolName(match[1]);
      if (!name) continue;

      calls.push({
        name,
        arguments: this.readLegacyBracketArguments(name, match[2] || '')
      });
    }

    return calls;
  }

  private readLegacyBracketArguments(
    toolName: AiAssistantToolCall['name'],
    value: string
  ): Record<string, unknown> {
    const trimmed = value.trim();

    if (!trimmed) {
      return {};
    }

    const args: Record<string, unknown> = {};
    const pairPattern = /([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;,]+))/g;

    for (const match of trimmed.matchAll(pairPattern)) {
      args[match[1]] = this.normalizeLegacyBracketValue(match[2] ?? match[3] ?? match[4] ?? '');
    }

    if (Object.keys(args).length === 0) {
      args[this.getDefaultArgumentName(toolName)] = trimmed;
    }

    return this.normalizeToolArgumentAliases(toolName, args);
  }

  private normalizeLegacyBracketValue(value: string): unknown {
    const trimmed = value.trim();

    if (/^-?\d+$/.test(trimmed)) {
      return Number(trimmed);
    }

    if (
      (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
      (trimmed.startsWith('{') && trimmed.endsWith('}'))
    ) {
      try {
        return JSON.parse(trimmed) as unknown;
      } catch (_error: unknown) {
        return trimmed;
      }
    }

    return trimmed;
  }

  private getDefaultArgumentName(toolName: AiAssistantToolCall['name']): string {
    if (toolName === 'searchObjects') {
      return 'search';
    }

    if (toolName === 'getTableColumns') {
      return 'tableName';
    }

    if (toolName === 'runReadonlyQuery') {
      return 'sql';
    }

    return 'search';
  }

  private extractJsonValues(content: string): string[] {
    const trimmed = content.trim();
    const fencedJson = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
    const candidate = fencedJson?.[1]?.trim() || trimmed;
    const values: string[] = [];
    let start = -1;
    let closers: string[] = [];
    let inString = false;
    let escaping = false;

    for (let index = 0; index < candidate.length; index++) {
      const char = candidate[index];

      if (escaping) {
        escaping = false;
        continue;
      }

      if (char === '\\' && inString) {
        escaping = true;
        continue;
      }

      if (char === '"') {
        inString = !inString;
        continue;
      }

      if (inString) {
        continue;
      }

      if (char === '{' || char === '[') {
        if (closers.length === 0) {
          start = index;
        }

        closers.push(char === '{' ? '}' : ']');
        continue;
      }

      if ((char === '}' || char === ']') && closers.length > 0) {
        const expectedCloser = closers[closers.length - 1];

        if (char !== expectedCloser) {
          closers = [];
          start = -1;
          continue;
        }

        closers.pop();

        if (closers.length === 0 && start >= 0) {
          values.push(candidate.slice(start, index + 1));
          start = -1;
        }
      }
    }

    return values;
  }

  private normalizeMessages(messages: AiAssistantAgentChatMessage[] = [], maxMessages = 10): AiModelMessage[] {
    const normalizedMessages = messages
      .filter((message) => message && (message.role === 'user' || message.role === 'assistant'))
      .map((message) => ({
        role: message.role,
        content: this.truncateText(
          this.sanitizeConversationMessage(message.role, String(message.content || '').trim()),
          this.getMessagePromptLimit(message.role)
        )
      }))
      .filter((message) => message.content.length > 0);

    if (normalizedMessages.length === 0) {
      throw new Error('Chat message was not provided.');
    }

    return normalizedMessages.slice(-maxMessages);
  }

  private sanitizeConversationMessage(role: 'user' | 'assistant', content: string): string {
    if (role === 'user') {
      return content;
    }

    if (this.isAssistantToolRequestOnly(content)) {
      return '';
    }

    return this.removeToolCallSyntax(content).trim();
  }

  private isAssistantToolRequestOnly(content: string): boolean {
    const normalized = content.trim();

    if (!normalized) {
      return true;
    }

    return this.parseToolCalls(normalized).length > 0 &&
      this.removeToolCallSyntax(normalized).trim().length === 0;
  }

  private removeToolCallSyntax(content: string): string {
    let result = content;

    for (const jsonText of this.extractJsonValues(content)) {
      const parsed = this.parseJsonValue(jsonText);
      if (parsed === null) {
        continue;
      }

      if (this.readRawToolCalls(parsed).length > 0) {
        result = result.replace(jsonText, '');
      }
    }

    return result.replace(
      /\[\s*(?:database-action|databaseAction|dbolt-action)\s*:\s*([A-Za-z_][\w-]*)\s*(?::\s*([^\]]*))?\]/g,
      ''
    );
  }

  private cleanFinalAnswer(content: string, responseLanguage: string): string {
    const toolCalls = this.parseToolCalls(content);
    const isPortuguese = responseLanguage.includes('Portuguese');

    if (toolCalls.length > 0) {
      return isPortuguese
        ? 'Não consegui concluir a consulta dentro do limite desta solicitação. Tente refinar a pergunta.'
        : 'I could not finish the query within this request limit. Try refining the question.';
    }

    let answer = this.removeToolCallSyntax(content).trim();
    const replacements: Array<[RegExp, string]> = isPortuguese
      ? [
        [/`?getSchemaSummary`?/gi, 'leitura do schema'],
        [/`?searchObjects`?/gi, 'busca de tabelas e views'],
        [/`?getTableColumns`?/gi, 'leitura da estrutura da tabela'],
        [/`?runReadonlyQuery`?/gi, 'consulta somente leitura'],
        [/`?connectionKey`?/gi, 'acesso ao banco de dados'],
        [/`?(?:databaseActions|toolCalls?)`?/gi, 'operação interna']
      ]
      : [
        [/`?getSchemaSummary`?/gi, 'schema lookup'],
        [/`?searchObjects`?/gi, 'table and view search'],
        [/`?getTableColumns`?/gi, 'table structure lookup'],
        [/`?runReadonlyQuery`?/gi, 'read-only query'],
        [/`?connectionKey`?/gi, 'database connection'],
        [/`?(?:databaseActions|toolCalls?)`?/gi, 'internal operation']
      ];

    for (const [pattern, replacement] of replacements) {
      answer = answer.replace(pattern, replacement);
    }

    if (answer) {
      return answer;
    }

    return isPortuguese
      ? 'Não consegui concluir a resposta nesta tentativa. Tente novamente.'
      : 'I could not finish the answer this time. Please try again.';
  }

  private getResponseLanguage(appLanguage: unknown): string {
    return appLanguage === 'pt-BR' ? 'Brazilian Portuguese (pt-BR)' : 'English (en)';
  }

  private truncateText(value: string, maxLength: number): string {
    if (value.length <= maxLength) {
      return value;
    }

    return `${value.slice(0, maxLength)}...`;
  }

  private getMessagePromptLimit(role: 'user' | 'assistant'): number {
    return role === 'assistant' ? 4000 : 8000;
  }
}

export default new AiAssistantAgentService();
