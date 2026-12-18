export class VaultError extends Error {
    code;
    constructor(message, code) {
        super(message);
        this.name = new.target.name;
        this.code = code;
    }
}
export class VaultKeyError extends VaultError {
    constructor(message, code = "VAULT_KEY") {
        super(message, code);
    }
}
export class VaultFormatError extends VaultKeyError {
    constructor(message) {
        super(message, "VAULT_FORMAT");
    }
}
export class VaultAccessError extends VaultError {
    constructor(message) {
        super(message, "VAULT_ACCESS");
    }
}
export class VaultExpiredError extends VaultError {
    constructor(message) {
        super(message, "VAULT_EXPIRED");
    }
}
export class VaultNotFoundError extends VaultError {
    constructor(message) {
        super(message, "VAULT_NOT_FOUND");
    }
}
/**
 * An audit record could not be written (strict mode), or a production-shaped
 * vault was configured without a usable audit sink. `cause` is the sink's
 * own failure; when the vault operation had also failed, that error is
 * preserved on `operationError`.
 */
export class VaultAuditError extends VaultError {
    operationError;
    constructor(message, options) {
        super(message, "VAULT_AUDIT");
        if (options?.cause !== undefined)
            this.cause = options.cause;
        this.operationError = options?.operationError;
    }
}
