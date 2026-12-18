/** HTML pages for the one-time secret intake. Rendering only: no intake state lives here. */
export declare function page(title: string, body: string): Response;
export declare function errorResponse(status: number, title: string, message: string): Response;
export interface SecretFormView {
    key: string;
    label: string;
    hint: string;
    formToken: string;
    expiresAt: number;
}
export declare function formPage(view: SecretFormView, path: string, appName: string, now: number, maxValueBytes: number): Response;
export declare function receivedPage(view: {
    key: string;
}, appName: string): Response;
