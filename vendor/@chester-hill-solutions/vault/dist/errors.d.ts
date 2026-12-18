export declare class VaultError extends Error {
    readonly code: string;
    constructor(message: string, code: string);
}
export declare class VaultKeyError extends VaultError {
    constructor(message: string, code?: string);
}
export declare class VaultFormatError extends VaultKeyError {
    constructor(message: string);
}
export declare class VaultAccessError extends VaultError {
    constructor(message: string);
}
export declare class VaultExpiredError extends VaultError {
    constructor(message: string);
}
export declare class VaultNotFoundError extends VaultError {
    constructor(message: string);
}
/**
 * An audit record could not be written (strict mode), or a production-shaped
 * vault was configured without a usable audit sink. `cause` is the sink's
 * own failure; when the vault operation had also failed, that error is
 * preserved on `operationError`.
 */
export declare class VaultAuditError extends VaultError {
    readonly operationError: unknown;
    constructor(message: string, options?: {
        cause?: unknown;
        operationError?: unknown;
    });
}
