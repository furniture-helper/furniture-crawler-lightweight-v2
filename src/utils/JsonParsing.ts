export function readRecord(value: unknown, context: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new TypeError(`${context} must be a JSON object`);
    }
    return value as Record<string, unknown>;
}

export function readArrayProperty(
    record: Record<string, unknown>,
    property: string,
    context: string,
): unknown[] {
    const value = record[property];
    if (value === undefined || value === null) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw new TypeError(`${context}.${property} must be an array`);
    }
    return value;
}

export function readStringProperty(
    record: Record<string, unknown>,
    property: string,
    context: string,
): string {
    const value = record[property];
    if (value === undefined || value === null) {
        return '';
    }
    if (typeof value !== 'string') {
        throw new TypeError(`${context}.${property} must be a string`);
    }
    return value;
}

export function readBooleanProperty(
    record: Record<string, unknown>,
    property: string,
    context: string,
): boolean {
    const value = record[property];
    if (value === undefined || value === null) {
        return false;
    }
    if (typeof value !== 'boolean') {
        throw new TypeError(`${context}.${property} must be a boolean`);
    }
    return value;
}

export function readIntegerProperty(
    record: Record<string, unknown>,
    property: string,
    context: string,
): number {
    const value = record[property];
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new TypeError(`${context}.${property} must be a safe integer`);
    }
    return value;
}
