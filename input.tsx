/** @jsxImportSource clemtui */
import { read, createControl, bindValue, type ControlProps } from "./controls";
import { CreateSignal } from "./signal";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function split(value: string) {
    return Array.from(graphemes.segment(value), part => part.segment);
}
function singleLine(value: string) {
    return Bun.stripANSI(value).replace(/\r\n?|\n|\t/g, " ").replace(/[\x00-\x1f\x7f-\x9f]/g, "");
}

export type TextInputProps = ControlProps & {
    label?: string;
    value?: string;
    defaultValue?: string;
    placeholder?: string;
    width?: number | "auto";
    minWidth?: number;
    maxWidth?: number;
    maxLength?: number;
    mask?: boolean;
    error?: string;
    onChange?: (text: string) => void;
    onSubmit?: (text: string) => void;
    onCancel?: () => void;
};

/** A cell-based editing window. The caret is drawn with the rest of the frame. */
export function TextInput(initial: TextInputProps) {
    const bind = createControl();
    const local = CreateSignal(read(initial.defaultValue) ?? "");
    const caret = CreateSignal(split(singleLine(read(initial.value) ?? local.value)).length);
    return (props: TextInputProps) => {
        const { value, change } = bindValue(local, props.value, props.onChange);
        const chars = split(singleLine(value));
        const pos = Math.min(chars.length, caret.value);
        const display = read(props.mask) ? chars.map(() => "•") : chars;
        const placeholder = chars.length ? "" : singleLine(read(props.placeholder) ?? "");
        const requested = read(props.width) ?? 22;
        // Reserve the caret cell even when blurred so focus never shifts siblings.
        const desired = requested === "auto" ? Bun.stringWidth(display.join("") || placeholder) + 1 : requested;
        const width = Math.max(1, Math.floor(Math.min(read(props.maxWidth) ?? Infinity,
            Math.max(read(props.minWidth) ?? 1, desired))));
        let start = pos, before = 0;
        while (start && before + Bun.stringWidth(display[start - 1]!) < width) {
            before += Bun.stringWidth(display[--start]!);
        }

        function replace(from: number, to: number, insert = "") {
            const available = Math.max(0, (props.maxLength ?? Infinity) - chars.length + to - from);
            const prefix = chars.slice(0, from).join("") + split(singleLine(insert)).slice(0, available).join("");
            caret.value = split(prefix).length;
            change(prefix + chars.slice(to).join(""));
        }
        const control = bind(props, event => {
            const { key, ctrl, text } = event;
            if (key === "Home" || (ctrl && key === "a")) caret.value = 0;
            else if (key === "End" || (ctrl && key === "e")) caret.value = chars.length;
            else if (key === "ArrowLeft" || key === "ArrowRight") {
                const next = pos + (key === "ArrowLeft" ? -1 : 1);
                if (next < 0 || next > chars.length) return event.held;
                caret.value = next;
            }
            else if (key === "Backspace") replace(Math.max(0, pos - 1), pos);
            else if (key === "Delete") replace(pos, Math.min(pos + 1, chars.length));
            else if (ctrl && key === "u") replace(0, pos);
            else if (ctrl && key === "k") replace(pos, chars.length);
            else if (key === "Enter" && props.onSubmit) props.onSubmit(value);
            else if (key === "Escape" && props.onCancel) props.onCancel();
            else if (text) replace(pos, pos, text);
            else return false;
            return true;
        }, ({ localX }) => {
            let x = 2, i = start;
            for (; i < display.length; i++) {
                if (i === pos && control.active) x++;
                x += Bun.stringWidth(display[i]!);
                if (x > localX) break;
            }
            caret.value = i;
        });

        const left = display.slice(start, pos).join("");
        const right = chars.length ? display.slice(pos) : split(placeholder);
        let line = left + (control.active ? "│" : "");
        let cells = Bun.stringWidth(line);
        for (const char of right) {
            const size = Bun.stringWidth(char);
            if (cells + size > width) break;
            line += char;
            cells += size;
        }
        const error = read(props.error);
        return <vertical>
            {!!read(props.label) && <text bold>{props.label}</text>}
            <clickable {...control.handlers} textInput>
                <text color={error ? "red" : control.color} underline={control.active || control.hovered}>
                    {control.mark}[{line}{" ".repeat(width - cells)}]
                </text>
            </clickable>
            {!!error && <text color="red">! {error}</text>}
        </vertical>;
    };
}
