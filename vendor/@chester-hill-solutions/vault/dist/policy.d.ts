export type SecretAction = "read" | "write" | "delete" | "rotate";
export interface SecretGrant {
    prefix: string;
    actions: SecretAction[];
}
export interface SecretPolicy {
    allows(key: string, action: SecretAction): boolean;
    describe(): Array<{
        prefix: string;
        actions: SecretAction[];
    }>;
}
export declare function createSecretPolicy(grants: readonly SecretGrant[]): SecretPolicy;
