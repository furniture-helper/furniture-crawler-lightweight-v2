export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogRecord = Readonly<Record<string, unknown>>;

export interface LogEntry {
    level: LogLevel;
    timestamp: string;
    [key: string]: unknown;
}

export class JsonLogger {
    private static instance: JsonLogger | undefined;
    private minimumLevel: LogLevel | undefined;

    private constructor() {}

    static getInstance(): JsonLogger {
        JsonLogger.instance ??= new JsonLogger();
        return JsonLogger.instance;
    }

    log(level: LogLevel, record: LogRecord): void {
        const minimumLevel = (this.minimumLevel ??= this.readMinimumLevel());
        if (this.levelPriority(level) < this.levelPriority(minimumLevel)) {
            return;
        }

        const entry: LogEntry = {
            level,
            timestamp: new Date().toISOString(),
        };
        for (const [key, value] of Object.entries(record)) {
            if (key !== 'level' && key !== 'timestamp') {
                entry[key] = value;
            }
        }
        console.log(JSON.stringify(entry));
    }

    private readMinimumLevel(): LogLevel {
        const configuredLevel = process.env.LOG_LEVEL?.trim().toLowerCase();
        switch (configuredLevel) {
            case undefined:
            case '':
            case 'info':
                return 'info';
            case 'debug':
            case 'warn':
            case 'error':
                return configuredLevel;
            case 'warning':
                return 'warn';
            default:
                console.warn(`Unsupported LOG_LEVEL "${configuredLevel}"; defaulting to info`);
                return 'info';
        }
    }

    private levelPriority(level: LogLevel): number {
        return { debug: 0, info: 1, warn: 2, error: 3 }[level];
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
