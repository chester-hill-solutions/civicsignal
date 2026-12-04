export type SearchParamValue = string | number | boolean | null | undefined;
export type SearchParamUpdates = Record<string, SearchParamValue>;
export type SetSearchParamsOptions = {
    replace?: boolean;
    state?: unknown;
    preventScrollReset?: boolean;
};
export type SetSearchParamsFn = (nextInit: URLSearchParams | ((prev: URLSearchParams) => URLSearchParams), options?: SetSearchParamsOptions) => void;
export type ListParamOptions = {
    /** Delimiter used in the URL. Defaults to "|". */
    separator?: string;
    /** Trim each value. Defaults to true. */
    trim?: boolean;
    /** Lowercase each value. Defaults to false. */
    lowercase?: boolean;
};
export declare function createSearchParams(params: SearchParamUpdates): URLSearchParams;
export declare function updateSearchParams(currentParams: URLSearchParams, updates: SearchParamUpdates): URLSearchParams;
export declare function getStringParam(searchParams: URLSearchParams, name: string, options?: {
    defaultValue?: string;
    trim?: boolean;
    lowercase?: boolean;
}): string;
export declare function getOptionalStringParam(searchParams: URLSearchParams, name: string, options?: {
    trim?: boolean;
    lowercase?: boolean;
}): string | null;
export declare function getIntParam(searchParams: URLSearchParams, name: string, options?: {
    defaultValue?: number;
    min?: number;
    max?: number;
}): number | null;
export declare function getListParam(searchParams: URLSearchParams, name: string, options?: ListParamOptions): string[];
/**
 * Set a repeatable parameter as one delimited value (the form most routers and
 * static hosts preserve). An empty list clears the parameter, so it composes
 * with `updateSearchParams`.
 */
export declare function setListParam(updates: SearchParamUpdates, name: string, values: readonly string[], options?: ListParamOptions): SearchParamUpdates;
export declare function setSearchParamsWithUpdates(setSearchParams: SetSearchParamsFn, updates: SearchParamUpdates, options?: SetSearchParamsOptions): void;
export declare function withPageReset(updates: SearchParamUpdates, pageParam?: string | null | undefined): SearchParamUpdates;
