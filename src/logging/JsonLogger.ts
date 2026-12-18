export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogRecord = Readonly<Record<string, unknown>>;

export interface LogEntry {
    level: LogLevel;
    timestamp: string;
    record: LogRecord;
}

export class JsonLogger {
    private static instance: JsonLogger | undefined;

    private constructor() {}

    static getInstance(): JsonLogger {
        JsonLogger.instance ??= new JsonLogger();
        return JsonLogger.instance;
    }

    log(level: LogLevel, record: LogRecord): void {
        const entry: LogEntry = {
            level,
            timestamp: new Date().toISOString(),
            record,
        };
        console.log(JSON.stringify(entry));
    }

    debug(record: LogRecord): void {
        this.log('debug', record);
    }

    info(record: LogRecord): void {
        this.log('info', record);
    }

    warn(record: LogRecord): void {
        this.log('warn', record);
    }

    error(record: LogRecord): void {
        this.log('error', record);
    }
}

export const logger = JsonLogger.getInstance();
