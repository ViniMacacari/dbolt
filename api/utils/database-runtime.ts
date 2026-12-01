type EventfulConnection = {
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
};

function readDurationSetting(variableName: string, fallbackMs: number): number {
  const rawValue = process.env[variableName];

  if (rawValue === undefined || rawValue.trim() === '') {
    return fallbackMs;
  }

  const parsedValue = Number.parseInt(rawValue, 10);

  return Number.isFinite(parsedValue) && parsedValue >= 0 ? parsedValue : fallbackMs;
}

/**
 * Time budget to open a new connection. Without it a dropped network keeps the
 * request pending until the operating system gives up on the TCP handshake.
 */
export const DB_CONNECT_TIMEOUT_MS = readDurationSetting('DBOLT_DB_CONNECT_TIMEOUT_MS', 20_000);

/**
 * TCP keep-alive probe delay. It is what turns a silently dead link into a real
 * connection error instead of a query that never settles.
 */
export const DB_KEEP_ALIVE_DELAY_MS = readDurationSetting('DBOLT_DB_KEEP_ALIVE_DELAY_MS', 10_000);

/**
 * Server side statement timeout. Disabled by default so legitimately slow
 * queries are allowed to finish, and opt-in through the environment variable.
 */
export const DB_STATEMENT_TIMEOUT_MS = readDurationSetting('DBOLT_DB_STATEMENT_TIMEOUT_MS', 0);

/**
 * Driver side request timeout. Defaults to unlimited so the SQL Server driver
 * stops aborting slow queries after its own 15 second default.
 */
export const DB_REQUEST_TIMEOUT_MS = readDurationSetting('DBOLT_DB_REQUEST_TIMEOUT_MS', 0);

export const DB_CANCEL_TIMEOUT_MS = readDurationSetting('DBOLT_DB_CANCEL_TIMEOUT_MS', 5_000);

export const DB_CLOSE_TIMEOUT_MS = readDurationSetting('DBOLT_DB_CLOSE_TIMEOUT_MS', 5_000);

export const DB_KEEP_ALIVE_INTERVAL_MS = readDurationSetting('DBOLT_DB_KEEP_ALIVE_INTERVAL_MS', 5_000);

export const DB_KEEP_ALIVE_PROBES = readDurationSetting('DBOLT_DB_KEEP_ALIVE_PROBES', 3);

const CONNECTION_LOST_PATTERNS = [
  'not connected',
  'connection down',
  'connection is closed',
  'connection closed',
  'connection terminated',
  'connection lost',
  'connection reset',
  'connection failed',
  'socket closed',
  'socket hang up',
  'server closed the connection',
  'client has encountered a connection error',
  'protocol_connection_lost',
  'econnreset',
  'econnrefused',
  'econnaborted',
  'etimedout',
  'esocket',
  'econnclosed',
  'enotopen',
  'ehostunreach',
  'enetunreach',
  'enetdown',
  'epipe',
  'njs-500',
  'njs-503',
  'dpi-1080',
  'ora-03113',
  'ora-03114',
  'ora-03135',
  'connection lost to database',
  'error reading data from the connection',
  'error writing data to the connection',
  'connection shutdown',
  '-10807',
  '-10709',
  '-10108'
];

export function isConnectionLostError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return typeof error === 'string' && CONNECTION_LOST_PATTERNS.some((pattern) => error.toLowerCase().includes(pattern));
  }

  const details = error as Record<string, unknown>;
  const text = [details['message'], details['code'], details['sqlState'], details['errno']]
    .filter((value) => value !== undefined && value !== null)
    .map((value) => String(value))
    .join(' ')
    .toLowerCase();

  return CONNECTION_LOST_PATTERNS.some((pattern) => text.includes(pattern));
}

export async function closeWithin(
  close: () => Promise<unknown>,
  databaseName: string,
  timeoutMs: number = DB_CLOSE_TIMEOUT_MS
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const closing = Promise.resolve()
    .then(close)
    .then(
      () => true,
      (error: unknown) => {
        console.warn(`Could not close the ${databaseName} connection cleanly:`, error);
        return true;
      }
    );

  const timedOut = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });

  try {
    const closed = await Promise.race([closing, timedOut]);

    if (!closed) {
      console.warn(`Gave up waiting for the ${databaseName} connection to close after ${timeoutMs}ms.`);
    }
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/**
 * Database drivers emit `error` on their connection objects when the link dies
 * outside of a query (network drop, server restart, idle timeout). An emitter
 * without an `error` listener makes Node throw, which crashes the Electron main
 * process and shows the native crash dialog. Listening keeps the failure as
 * data: the connection is dropped from the pool and the next query reports a
 * normal "not connected" error that the UI already knows how to recover from.
 */
export function watchConnectionFailures(
  connection: unknown,
  databaseName: string,
  onConnectionLost: (error: unknown) => void
): void {
  const emitter = connection as Partial<EventfulConnection> | null;

  if (typeof emitter?.on !== 'function') {
    return;
  }

  emitter.on('error', (error: unknown) => {
    console.warn(`Lost the ${databaseName} connection:`, error);
    onConnectionLost(error);
  });
}
