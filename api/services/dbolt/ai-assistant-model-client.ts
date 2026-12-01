import type {
  AiAssistantProvider,
  AiAssistantResolvedSettings
} from './ai-assistant-settings.js';
import OpenAiOAuth from './ai-assistant-openai-oauth.js';

const MAX_OUTPUT_TOKENS = 16384;
const PROMPT_SEGMENT_SEPARATOR = '\n\n';

export interface AiModelMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiModelSystemPrompt {
  fixedRules: string;
  collectedData: string;
  turnState: string;
}

interface AnthropicSystemBlock {
  type: 'text';
  text: string;
  cache_control?: { type: 'ephemeral' };
}

export interface AiModelCompletion {
  content: string;
  model: string;
  reasoning?: string;
}

export interface AiModelStreamHandlers {
  onReasoning?: (delta: string) => void;
  onText?: (delta: string) => void;
  signal?: AbortSignal;
}

interface ServerSentEvent {
  event?: string;
  data: string;
}

interface ChatCompletionStreamChunk {
  model?: string;
  error?: ChatCompletionError;
  choices?: Array<{
    finish_reason?: string | null;
    native_finish_reason?: string | null;
    error?: ChatCompletionError;
    delta?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{
        index?: number;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
  }>;
}

interface OpenAiOAuthStreamEvent {
  type?: string;
  delta?: string;
  item?: {
    type?: string;
    name?: string;
    arguments?: unknown;
  };
  response?: OpenAiOAuthResponsesResponse & {
    error?: { message?: string } | null;
    incomplete_details?: { reason?: string } | null;
  };
  message?: string;
  error?: { message?: string } | null;
}

interface ChatCompletionResponse {
  model?: string;
  error?: ChatCompletionError;
  choices?: Array<{
    finish_reason?: string | null;
    native_finish_reason?: string | null;
    error?: ChatCompletionError;
    message?: {
      content?: string | null;
      error?: ChatCompletionError;
      function_call?: {
        name?: string;
        arguments?: unknown;
      };
      tool_calls?: Array<{
        function?: {
          name?: string;
          arguments?: unknown;
        };
      }>;
    };
  }>;
}

interface ChatCompletionError {
  code?: string | number | null;
  message?: string;
  metadata?: {
    provider_name?: string;
    raw?: unknown;
    [key: string]: unknown;
  };
}

interface ChatCompletionErrorResponse {
  error?: ChatCompletionError;
  message?: string;
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{
        text?: string;
        functionCall?: {
          name?: string;
          args?: Record<string, unknown>;
        };
      }>;
    };
    safetyRatings?: Array<{
      category?: string;
      probability?: string;
    }>;
  }>;
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: Array<{
    text: string;
  }>;
}

interface AnthropicMessageResponse {
  model?: string;
  content?: Array<{
    type?: string;
    text?: string;
    name?: string;
    input?: Record<string, unknown>;
  }>;
}

interface OpenAiOAuthResponsesResponse {
  model?: string;
  output_text?: string;
  output?: Array<{
    type?: string;
    name?: string;
    arguments?: unknown;
    content?: Array<{
      type?: string;
      text?: string;
    }>;
  }>;
}

interface NativeDatabaseActionCall {
  name?: string;
  arguments?: Record<string, unknown>;
}

class AiAssistantModelClient {
  async complete(
    settings: AiAssistantResolvedSettings,
    systemPrompt: AiModelSystemPrompt,
    messages: AiModelMessage[]
  ): Promise<AiModelCompletion> {
    if (settings.provider === 'anthropic') {
      return await this.completeWithAnthropic(settings.model, settings.apiKey, systemPrompt, messages);
    }

    const plainPrompt = this.toPlainSystemPrompt(systemPrompt);

    if (settings.provider === 'openai-oauth') {
      return await this.completeWithOpenAiOAuth(settings.model, plainPrompt, messages);
    }

    if (settings.provider === 'gemini') {
      return await this.completeWithGemini(settings.model, settings.apiKey, plainPrompt, messages);
    }

    if (settings.provider === 'openrouter') {
      return await this.completeWithOpenRouter(
        settings.baseUrl,
        settings.model,
        settings.apiKey,
        plainPrompt,
        messages
      );
    }

    return await this.completeWithOpenAiCompatible(
      settings.baseUrl,
      settings.model,
      settings.apiKey,
      plainPrompt,
      messages,
      {},
      0.2
    );
  }

  supportsStreaming(provider: AiAssistantProvider): boolean {
    return provider === 'openai-oauth' || provider === 'openrouter';
  }

  async stream(
    settings: AiAssistantResolvedSettings,
    systemPrompt: AiModelSystemPrompt,
    messages: AiModelMessage[],
    handlers: AiModelStreamHandlers = {}
  ): Promise<AiModelCompletion> {
    if (!this.supportsStreaming(settings.provider)) {
      const completion = await this.complete(settings, systemPrompt, messages);
      handlers.onText?.(completion.content);
      return completion;
    }

    const plainPrompt = this.toPlainSystemPrompt(systemPrompt);

    if (settings.provider === 'openai-oauth') {
      return await this.streamWithOpenAiOAuth(settings.model, plainPrompt, messages, handlers);
    }

    return await this.streamWithOpenRouter(
      settings.baseUrl,
      settings.model,
      settings.apiKey,
      plainPrompt,
      messages,
      handlers
    );
  }

  private async streamWithOpenAiOAuth(
    model: string,
    systemPrompt: string,
    messages: AiModelMessage[],
    handlers: AiModelStreamHandlers
  ): Promise<AiModelCompletion> {
    const transport = await OpenAiOAuth.getTransport();
    const buildBody = (includeReasoningSummary: boolean): string => JSON.stringify({
      model,
      instructions: systemPrompt,
      input: this.normalizeChatMessages(messages).map((message) => ({
        role: message.role,
        content: message.content
      })),
      max_output_tokens: MAX_OUTPUT_TOKENS,
      store: false,
      stream: true,
      ...(includeReasoningSummary ? { reasoning: { summary: 'auto' } } : {})
    });
    const request = async (includeReasoningSummary: boolean): Promise<Response> => await transport.request('/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream'
      },
      body: buildBody(includeReasoningSummary),
      signal: handlers.signal
    });

    let response = await request(true);

    if (!response.ok) {
      const errorMessage = await this.extractErrorMessage(response);
      if (!this.isUnsupportedReasoningError(errorMessage)) {
        throw new Error(errorMessage);
      }

      response = await request(false);
      if (!response.ok) {
        throw new Error(await this.extractErrorMessage(response));
      }
    }

    if (!response.body) {
      throw new Error('OpenAI OAuth did not return a response stream.');
    }

    let content = '';
    let reasoning = '';
    let resolvedModel = model;
    let completedResponse: OpenAiOAuthResponsesResponse | null = null;
    const calls: NativeDatabaseActionCall[] = [];
    const appendReasoning = (delta: string): void => {
      reasoning += delta;
      handlers.onReasoning?.(delta);
    };

    for await (const event of this.readServerSentEvents(response.body)) {
      const payload = this.parseStreamPayload<OpenAiOAuthStreamEvent>(event.data);
      if (!payload) continue;

      const type = payload.type || event.event || '';

      if (type === 'response.output_text.delta' && payload.delta) {
        content += payload.delta;
        handlers.onText?.(payload.delta);
      } else if (
        (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') &&
        payload.delta
      ) {
        appendReasoning(payload.delta);
      } else if (type === 'response.reasoning_summary_part.added' && reasoning.trim()) {
        appendReasoning('\n\n');
      } else if (type === 'response.output_item.done' && payload.item?.type === 'function_call' && payload.item.name) {
        calls.push({
          name: payload.item.name,
          arguments: this.parseNativeCallArguments(payload.item.arguments)
        });
      } else if (type === 'response.completed' || type === 'response.incomplete') {
        completedResponse = payload.response || null;
        resolvedModel = payload.response?.model || resolvedModel;
      } else if (type === 'response.failed' || type === 'error') {
        throw new Error(
          payload.response?.error?.message ||
          payload.error?.message ||
          payload.message ||
          'OpenAI OAuth returned an error while streaming the response.'
        );
      }
    }

    const finalContent = content.trim() ||
      (completedResponse ? this.readOpenAiOAuthOutput(completedResponse) : '') ||
      this.buildDatabaseActionsJson(calls);

    if (!finalContent) {
      throw new Error('OpenAI OAuth did not return a valid response.');
    }

    return {
      content: finalContent,
      model: resolvedModel,
      reasoning: reasoning.trim() || undefined
    };
  }

  private async streamWithOpenRouter(
    baseUrl: string,
    model: string,
    apiKey: string,
    systemPrompt: string,
    messages: AiModelMessage[],
    handlers: AiModelStreamHandlers
  ): Promise<AiModelCompletion> {
    const request = async (includeReasoning: boolean): Promise<Response> => await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'X-OpenRouter-Title': 'DBOLT Database Manager'
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          ...this.normalizeChatMessages(messages)
        ],
        max_tokens: MAX_OUTPUT_TOKENS,
        stream: true,
        ...(includeReasoning ? { reasoning: { effort: 'medium', exclude: false } } : {})
      }),
      signal: handlers.signal
    });

    let response = await request(true);

    if (!response.ok) {
      const errorMessage = await this.extractErrorMessage(response);
      if (!this.isUnsupportedReasoningError(errorMessage)) {
        throw new Error(errorMessage);
      }

      response = await request(false);
      if (!response.ok) {
        throw new Error(await this.extractErrorMessage(response));
      }
    }

    if (!response.body) {
      throw new Error('OpenRouter did not return a response stream.');
    }

    let content = '';
    let reasoning = '';
    let resolvedModel = model;
    const toolCalls = new Map<number, { name: string; arguments: string }>();

    for await (const event of this.readServerSentEvents(response.body)) {
      if (event.data.trim() === '[DONE]') break;

      const chunk = this.parseStreamPayload<ChatCompletionStreamChunk>(event.data);
      if (!chunk) continue;

      const chunkError = this.formatProviderError(chunk.error) ||
        this.formatProviderError(chunk.choices?.[0]?.error);
      if (chunkError) {
        throw new Error(chunkError);
      }

      resolvedModel = chunk.model || resolvedModel;
      const choice = chunk.choices?.[0];
      const delta = choice?.delta;

      const reasoningDelta = delta?.reasoning || delta?.reasoning_content;
      if (reasoningDelta) {
        reasoning += reasoningDelta;
        handlers.onReasoning?.(reasoningDelta);
      }

      if (delta?.content) {
        content += delta.content;
        handlers.onText?.(delta.content);
      }

      for (const toolCall of delta?.tool_calls || []) {
        const index = toolCall.index ?? 0;
        const current = toolCalls.get(index) || { name: '', arguments: '' };
        current.name += toolCall.function?.name || '';
        current.arguments += toolCall.function?.arguments || '';
        toolCalls.set(index, current);
      }

      if (choice?.finish_reason === 'error') {
        throw new Error([
          'Provider returned error',
          choice.native_finish_reason ? `Native finish reason: ${choice.native_finish_reason}` : ''
        ].filter(Boolean).join(' - '));
      }
    }

    const nativeCallJson = this.buildDatabaseActionsJson(
      [...toolCalls.values()]
        .filter((call) => call.name)
        .map((call) => ({ name: call.name, arguments: this.parseNativeCallArguments(call.arguments) }))
    );
    const finalContent = content.trim() || nativeCallJson;

    if (!finalContent) {
      throw new Error('The AI did not return a valid response.');
    }

    return {
      content: finalContent,
      model: resolvedModel,
      reasoning: reasoning.trim() || undefined
    };
  }

  private isUnsupportedReasoningError(message: string): boolean {
    const normalized = message.toLowerCase();
    return normalized.includes('reasoning') &&
      (normalized.includes('unsupported') ||
        normalized.includes('not supported') ||
        normalized.includes('unknown parameter') ||
        normalized.includes('unrecognized') ||
        normalized.includes('invalid'));
  }

  private parseStreamPayload<T>(data: string): T | null {
    const trimmed = data.trim();
    if (!trimmed || trimmed === '[DONE]') return null;

    try {
      return JSON.parse(trimmed) as T;
    } catch (_error: unknown) {
      return null;
    }
  }

  private async *readServerSentEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ServerSentEvent> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer = (buffer + decoder.decode(value, { stream: !done })).replace(/\r\n?/g, '\n');

        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const event = this.parseServerSentEvent(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
          if (event) yield event;
          boundary = buffer.indexOf('\n\n');
        }

        if (done) break;
      }

      const lastEvent = this.parseServerSentEvent(buffer);
      if (lastEvent) yield lastEvent;
    } finally {
      reader.releaseLock();
    }
  }

  private parseServerSentEvent(block: string): ServerSentEvent | null {
    const dataLines: string[] = [];
    let eventName: string | undefined;

    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;

      const separator = line.indexOf(':');
      const field = separator === -1 ? line : line.slice(0, separator);
      const value = separator === -1 ? '' : line.slice(separator + 1).replace(/^ /, '');

      if (field === 'data') {
        dataLines.push(value);
      } else if (field === 'event') {
        eventName = value;
      }
    }

    return dataLines.length ? { event: eventName, data: dataLines.join('\n') } : null;
  }

  private toPlainSystemPrompt(systemPrompt: AiModelSystemPrompt): string {
    return [systemPrompt.fixedRules, systemPrompt.collectedData, systemPrompt.turnState]
      .filter((segment) => segment.trim().length > 0)
      .join(PROMPT_SEGMENT_SEPARATOR);
  }

  private buildAnthropicSystemBlocks(systemPrompt: AiModelSystemPrompt): AnthropicSystemBlock[] {
    const blocks: AnthropicSystemBlock[] = [];

    if (systemPrompt.fixedRules.trim()) {
      blocks.push({
        type: 'text',
        text: systemPrompt.fixedRules,
        cache_control: { type: 'ephemeral' }
      });
    }

    if (systemPrompt.collectedData.trim()) {
      blocks.push({
        type: 'text',
        text: systemPrompt.collectedData,
        cache_control: { type: 'ephemeral' }
      });
    }

    if (systemPrompt.turnState.trim()) {
      blocks.push({
        type: 'text',
        text: systemPrompt.turnState
      });
    }

    return blocks;
  }

  getProviderLabel(provider: AiAssistantProvider): string {
    if (provider === 'openai-oauth') {
      return 'OpenAI OAuth';
    }

    if (provider === 'anthropic') {
      return 'Claude';
    }

    if (provider === 'openrouter') {
      return 'OpenRouter';
    }

    return provider === 'gemini' ? 'Gemini' : 'OpenAI compatible';
  }

  private async completeWithOpenAiOAuth(
    model: string,
    systemPrompt: string,
    messages: AiModelMessage[]
  ): Promise<AiModelCompletion> {
    const transport = await OpenAiOAuth.getTransport();
    const response = await transport.request('/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        model,
        instructions: systemPrompt,
        input: this.normalizeChatMessages(messages).map((message) => ({
          role: message.role,
          content: message.content
        })),
        max_output_tokens: MAX_OUTPUT_TOKENS,
        store: false
      })
    });

    if (!response.ok) {
      throw new Error(await this.extractErrorMessage(response));
    }

    const completion = await response.json() as OpenAiOAuthResponsesResponse;
    const content = this.readOpenAiOAuthOutput(completion);

    if (!content) {
      throw new Error('OpenAI OAuth did not return a valid response.');
    }

    return {
      content,
      model: completion.model || model
    };
  }

  private readOpenAiOAuthOutput(completion: OpenAiOAuthResponsesResponse): string {
    const outputText = completion.output_text?.trim();
    if (outputText) return outputText;

    const text = (completion.output || [])
      .flatMap((item) => item.content || [])
      .filter((part) => part.type === 'output_text' || !part.type)
      .map((part) => part.text || '')
      .join('')
      .trim();

    if (text) return text;

    const calls = (completion.output || [])
      .filter((item) => item.type === 'function_call' && item.name)
      .map((item) => ({
        name: item.name,
        arguments: this.parseNativeCallArguments(item.arguments)
      }));

    return this.buildDatabaseActionsJson(calls);
  }

  private async completeWithOpenRouter(
    baseUrl: string,
    model: string,
    apiKey: string,
    systemPrompt: string,
    messages: AiModelMessage[]
  ): Promise<AiModelCompletion> {
    return await this.completeWithOpenAiCompatible(
      baseUrl,
      model,
      apiKey,
      systemPrompt,
      messages,
      {
        'X-OpenRouter-Title': 'DBOLT Database Manager'
      },
      undefined
    );
  }

  private async completeWithOpenAiCompatible(
    baseUrl: string,
    model: string,
    apiKey: string,
    systemPrompt: string,
    messages: AiModelMessage[],
    additionalHeaders: Record<string, string>,
    temperature: number | undefined
  ): Promise<AiModelCompletion> {
    try {
      return await this.requestOpenAiCompatible(
        baseUrl,
        model,
        apiKey,
        systemPrompt,
        messages,
        additionalHeaders,
        temperature,
        'max_tokens'
      );
    } catch (error: unknown) {
      if (!this.isUnsupportedTokenLimitError(error)) {
        throw error;
      }

      return await this.requestOpenAiCompatible(
        baseUrl,
        model,
        apiKey,
        systemPrompt,
        messages,
        additionalHeaders,
        temperature,
        'max_completion_tokens'
      );
    }
  }

  private isUnsupportedTokenLimitError(error: unknown): boolean {
    const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
    return message.includes('max_tokens') &&
      (message.includes('max_completion_tokens') ||
        message.includes('unsupported') ||
        message.includes('not supported'));
  }

  private async requestOpenAiCompatible(
    baseUrl: string,
    model: string,
    apiKey: string,
    systemPrompt: string,
    messages: AiModelMessage[],
    additionalHeaders: Record<string, string>,
    temperature: number | undefined,
    tokenLimitField: 'max_tokens' | 'max_completion_tokens'
  ): Promise<AiModelCompletion> {
    const body: Record<string, unknown> = {
      model,
      messages: [
        {
          role: 'system',
          content: systemPrompt
        },
        ...this.normalizeChatMessages(messages)
      ],
      [tokenLimitField]: MAX_OUTPUT_TOKENS
    };

    if (typeof temperature === 'number') {
      body['temperature'] = temperature;
    }

    const response = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...additionalHeaders
      },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      throw new Error(await this.extractErrorMessage(response));
    }

    const completion = (await response.json()) as ChatCompletionResponse;
    const completionError = this.readChatCompletionError(completion);

    if (completionError) {
      throw new Error(completionError);
    }

    const content = completion.choices?.[0]?.message?.content?.trim();
    const nativeCallJson = this.readOpenAiNativeCallsAsJson(completion);

    if (!content && !nativeCallJson) {
      throw new Error('The AI did not return a valid response.');
    }

    return {
      content: content || nativeCallJson,
      model: completion.model || model
    };
  }

  private async completeWithGemini(
    model: string,
    apiKey: string,
    systemPrompt: string,
    messages: AiModelMessage[]
  ): Promise<AiModelCompletion> {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: this.buildGeminiSystemPrompt(systemPrompt) }]
          },
          contents: this.normalizeGeminiMessages(messages),
          toolConfig: {
            functionCallingConfig: {
              mode: 'NONE'
            }
          },
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: MAX_OUTPUT_TOKENS
          }
        })
      }
    );

    if (!response.ok) {
      throw new Error(await this.extractErrorMessage(response));
    }

    const completion = (await response.json()) as GeminiGenerateContentResponse;
    const content = completion.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || '')
      .join('')
      .trim();
    const functionCallJson = this.readGeminiFunctionCallsAsJson(completion);

    if (!content && !functionCallJson) {
      throw new Error(this.buildEmptyGeminiResponseMessage(completion));
    }

    return {
      content: content || functionCallJson,
      model
    };
  }

  private async completeWithAnthropic(
    model: string,
    apiKey: string,
    systemPrompt: AiModelSystemPrompt,
    messages: AiModelMessage[]
  ): Promise<AiModelCompletion> {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'x-api-key': apiKey
      },
      body: JSON.stringify({
        model,
        system: this.buildAnthropicSystemBlocks(systemPrompt),
        messages: this.normalizeChatMessages(messages),
        max_tokens: MAX_OUTPUT_TOKENS,
        temperature: 0.2
      })
    });

    if (!response.ok) {
      throw new Error(await this.extractErrorMessage(response));
    }

    const completion = (await response.json()) as AnthropicMessageResponse;
    const content = completion.content
      ?.filter((part) => part.type === 'text' || !part.type)
      .map((part) => part.text || '')
      .join('')
      .trim();
    const nativeCallJson = this.readAnthropicNativeCallsAsJson(completion);

    if (!content && !nativeCallJson) {
      throw new Error('The AI did not return a valid response.');
    }

    return {
      content: content || nativeCallJson,
      model: completion.model || model
    };
  }

  private normalizeChatMessages(messages: AiModelMessage[]): AiModelMessage[] {
    const normalizedMessages: AiModelMessage[] = [];

    for (const message of messages) {
      const content = message.content.trim();
      if (!content) {
        continue;
      }

      if (normalizedMessages.length === 0 && message.role === 'assistant') {
        continue;
      }

      const previousMessage = normalizedMessages[normalizedMessages.length - 1];

      if (previousMessage?.role === message.role) {
        previousMessage.content = `${previousMessage.content}\n\n${content}`;
        continue;
      }

      normalizedMessages.push({
        role: message.role,
        content
      });
    }

    return normalizedMessages;
  }

  private normalizeGeminiMessages(messages: AiModelMessage[]): GeminiContent[] {
    const normalizedMessages: GeminiContent[] = [];

    for (const message of messages) {
      const content = message.content.trim();
      if (!content) {
        continue;
      }

      const role = message.role === 'assistant' ? 'model' : 'user';
      if (normalizedMessages.length === 0 && role === 'model') {
        continue;
      }

      const previousMessage = normalizedMessages[normalizedMessages.length - 1];
      if (previousMessage?.role === role) {
        previousMessage.parts[0].text = `${previousMessage.parts[0].text}\n\n${content}`;
        continue;
      }

      normalizedMessages.push({
        role,
        parts: [{ text: content }]
      });
    }

    const lastMessage = normalizedMessages[normalizedMessages.length - 1];
    if (lastMessage?.role === 'model') {
      normalizedMessages.push({
        role: 'user',
        parts: [{ text: 'Continue.' }]
      });
    }

    return normalizedMessages;
  }

  private buildGeminiSystemPrompt(systemPrompt: string): string {
    return [
      systemPrompt,
      'Gemini transport rule: return plain text only. Do not emit native call parts. When DBOLT asks for database actions, write the database action JSON as text.'
    ].join('\n\n');
  }

  private readGeminiFunctionCallsAsJson(completion: GeminiGenerateContentResponse): string {
    const calls = completion.candidates?.[0]?.content?.parts
      ?.map((part) => part.functionCall)
      .filter((call): call is { name?: string; args?: Record<string, unknown> } => Boolean(call?.name))
      .map((call) => ({
        name: call.name,
        arguments: call.args || {}
      })) || [];

    return this.buildDatabaseActionsJson(calls);
  }

  private readOpenAiNativeCallsAsJson(completion: ChatCompletionResponse): string {
    const message = completion.choices?.[0]?.message;
    const calls: NativeDatabaseActionCall[] = [];

    for (const toolCall of message?.tool_calls || []) {
      if (!toolCall.function?.name) {
        continue;
      }

      calls.push({
        name: toolCall.function.name,
        arguments: this.parseNativeCallArguments(toolCall.function.arguments)
      });
    }

    if (message?.function_call?.name) {
      calls.push({
        name: message.function_call.name,
        arguments: this.parseNativeCallArguments(message.function_call.arguments)
      });
    }

    return this.buildDatabaseActionsJson(calls);
  }

  private readAnthropicNativeCallsAsJson(completion: AnthropicMessageResponse): string {
    const calls = completion.content
      ?.filter((part) => part.type === 'tool_use' && part.name)
      .map((part) => ({
        name: part.name,
        arguments: part.input || {}
      })) || [];

    return this.buildDatabaseActionsJson(calls);
  }

  private buildDatabaseActionsJson(calls: NativeDatabaseActionCall[]): string {
    if (calls.length === 0) {
      return '';
    }

    return JSON.stringify({
      databaseActions: calls.map((call) => ({
        name: call.name,
        arguments: call.arguments || {}
      }))
    });
  }

  private parseNativeCallArguments(value: unknown): Record<string, unknown> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }

    if (typeof value !== 'string' || !value.trim()) {
      return {};
    }

    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch (_error: unknown) {
      return {};
    }
  }

  private buildEmptyGeminiResponseMessage(completion: GeminiGenerateContentResponse): string {
    const candidate = completion.candidates?.[0];
    const finishReason = candidate?.finishReason;
    const safetyCategories = candidate?.safetyRatings
      ?.filter((rating) => rating.probability && rating.probability !== 'NEGLIGIBLE')
      .map((rating) => `${rating.category || 'unknown'}:${rating.probability}`)
      .join(', ');

    if (finishReason) {
      return safetyCategories
        ? `The AI did not return a valid response. Gemini finish reason: ${finishReason}. Safety ratings: ${safetyCategories}.`
        : `The AI did not return a valid response. Gemini finish reason: ${finishReason}.`;
    }

    return 'The AI did not return a valid response.';
  }

  private async extractErrorMessage(response: Response): Promise<string> {
    const fallbackMessage = `Failed to call the AI provider (${response.status}).`;
    const responseText = await response.text().catch(() => '');

    if (!responseText) {
      return fallbackMessage;
    }

    try {
      const parsed = JSON.parse(responseText) as ChatCompletionErrorResponse;
      return this.formatProviderError(parsed.error) || parsed.message || fallbackMessage;
    } catch (_error: unknown) {
      return responseText.slice(0, 500) || fallbackMessage;
    }
  }

  private readChatCompletionError(completion: ChatCompletionResponse): string {
    const topLevelError = this.formatProviderError(completion.error);
    if (topLevelError) {
      return topLevelError;
    }

    for (const choice of completion.choices || []) {
      const choiceError = this.formatProviderError(choice.error) || this.formatProviderError(choice.message?.error);
      if (choiceError) {
        return choiceError;
      }

      if (choice.finish_reason === 'error') {
        return [
          'Provider returned error',
          choice.native_finish_reason ? `Native finish reason: ${choice.native_finish_reason}` : ''
        ].filter(Boolean).join(' - ');
      }
    }

    return '';
  }

  private formatProviderError(error: ChatCompletionError | undefined): string {
    if (!error) {
      return '';
    }

    const message = error.message || 'Provider returned error';
    const providerName = typeof error.metadata?.provider_name === 'string'
      ? error.metadata.provider_name
      : '';
    const rawMessage = this.extractRawProviderMessage(error.metadata?.raw);

    return [
      providerName ? `${providerName}: ${message}` : message,
      rawMessage && rawMessage !== message ? rawMessage : ''
    ].filter(Boolean).join(' - ');
  }

  private extractRawProviderMessage(raw: unknown): string {
    if (typeof raw === 'string') {
      const trimmedRaw = raw.trim();

      if (!trimmedRaw) {
        return '';
      }

      try {
        const parsedRaw = JSON.parse(trimmedRaw) as unknown;
        const parsedMessage = this.extractRawProviderMessage(parsedRaw);
        if (parsedMessage) {
          return parsedMessage;
        }
      } catch (_error: unknown) {
        // Keep the original raw string when the provider did not return JSON.
      }

      return trimmedRaw.slice(0, 800);
    }

    if (!raw || typeof raw !== 'object') {
      return '';
    }

    const directMessage = this.findStringProperty(raw, ['message', 'error_description', 'detail', 'error']);
    if (directMessage) {
      return directMessage.slice(0, 800);
    }

    const record = raw as Record<string, unknown>;
    const nestedError = record['error'];
    if (nestedError && typeof nestedError === 'object') {
      const nestedMessage = this.findStringProperty(nestedError, ['message', 'error_description', 'detail', 'error']);
      if (nestedMessage) {
        return nestedMessage.slice(0, 800);
      }
    }

    try {
      return JSON.stringify(raw).slice(0, 800);
    } catch (_error: unknown) {
      return '';
    }
  }

  private findStringProperty(value: unknown, keys: string[]): string {
    if (!value || typeof value !== 'object') {
      return '';
    }

    const record = value as Record<string, unknown>;

    for (const key of keys) {
      const property = record[key];
      if (typeof property === 'string' && property.trim()) {
        return property.trim();
      }
    }

    return '';
  }
}

export default new AiAssistantModelClient();
