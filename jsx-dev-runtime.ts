import { Fragment, jsx, type JSX, type Tag, type PropsFor } from "./jsx-runtime";
export { Fragment, type JSX } from "./jsx-runtime";

type Source = { fileName: string; lineNumber: number; columnNumber?: number };
const descriptions = new WeakMap<JSX.Element, string>();

export function describeError(element: JSX.Element, error: unknown) {
    const description = descriptions.get(element);
    if (!description || !(error instanceof Error)) return error;
    return new Error(`${description}: ${error.message}`, { cause: error });
}

export function jsxDEV<T extends Tag>(
    type: T,
    props: NoInfer<PropsFor<T>>,
    key?: Parameters<typeof jsx>[2],
    _staticChildren?: boolean,
    source?: Source,
    _self?: unknown,
) {
    const name = type === Fragment ? "Fragment"
        : typeof type === "string" ? type : type.name || "Anonymous";
    const location = source
        ? ` at ${source.fileName}:${source.lineNumber}${source.columnNumber == null ? "" : `:${source.columnNumber}`}`
        : "";
    const description = `<${name}>${location}`;
    try {
        const element = jsx(type, props, key);
        descriptions.set(element, description);
        return element;
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        throw new Error(`${description}: ${error.message}`, { cause: error });
    }
}
