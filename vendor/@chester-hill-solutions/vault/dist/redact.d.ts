export interface RedactOptions {
    /** Exact values shorter than 8 characters are ignored to avoid shredding ordinary text. */
    known?: readonly string[];
    replacement?: string;
}
export interface Redactor {
    redact(text: unknown): string;
}
export interface CredentialFieldDescriptor {
    key: string;
    secret: boolean;
}
export interface CredentialRedactOptions {
    /** Field descriptors classifying each value in `values` as secret or not. */
    fields?: readonly CredentialFieldDescriptor[];
    /** Credential values keyed by field key. */
    values?: Readonly<Record<string, string>>;
    /** Unclassified exact values; shorter than 8 characters are ignored. */
    known?: readonly string[];
    replacement?: string;
}
export declare function createRedactor(options?: RedactOptions): Redactor;
export declare function createCredentialRedactor(options?: CredentialRedactOptions): Redactor;
