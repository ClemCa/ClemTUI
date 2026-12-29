import { Fragment, jsx, type Tag, type PropsFor } from "./jsx-runtime";
export { Fragment, type JSX } from "./jsx-runtime";

type Source = { fileName: string; lineNumber: number; columnNumber?: number };

export function jsxDEV<T extends Tag>(
    type: T,
    props: NoInfer<PropsFor<T>>,
    key?: Parameters<typeof jsx>[2],
    _staticChildren?: boolean,
    source?: Source,
    _self?: unknown,
) {
    try {
        return jsx(type, props, key);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        const name = type === Fragment ? "Fragment"
            : typeof type === "string" ? type : type.name || "Anonymous";
        const location = source
            ? ` at ${source.fileName}:${source.lineNumber}${source.columnNumber == null ? "" : `:${source.columnNumber}`}`
            : "";
        throw new Error(`<${name}>${location}: ${error.message}`, { cause: error });
    }
}
