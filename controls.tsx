import { useSignal, useState } from "./hooks";
import { isSignal, unwrap } from "./signal";
import type { Children, JSX } from "./jsx-runtime";
import type { KeyEvent } from "./keyboard";
import type { ClickEvent } from "./mouse";

export type ControlProps = {
    disabled?: boolean;
    autoFocus?: boolean;
    color?: string;
    onKey?: (event: KeyEvent) => boolean | void;
    onFocus?: () => void;
    onBlur?: () => void;
};

/** Primitive signal handles also satisfy the primitive prop types. */
export function read<T>(value: T): T {
    return isSignal(value) ? unwrap(value) as T : value;
}

export function useValue<T>(value: T | undefined, initial: T, onChange?: (next: T) => void) {
    const [local, setLocal] = useState(() => read(initial));
    const current = value === undefined ? local : read(value);
    return [current, (next: T) => {
        if (Object.is(current, next)) return;
        if (value === undefined) setLocal(next);
        onChange?.(next);
    }] as const;
}

export function activate({ key }: KeyEvent) { return key === "Enter" || key === " "; }

export function useControl(props: ControlProps, key: (event: KeyEvent) => boolean | void, click?: (event: ClickEvent) => void) {
    const focused = useSignal(false), hover = useSignal(false);
    const disabled = read(props.disabled) ?? false;
    const active = !disabled && focused.value;
    const handlers = {
        focusable: !disabled, autoFocus: props.autoFocus,
        onFocus() { focused.value = true; props.onFocus?.(); },
        onBlur() { focused.value = false; props.onBlur?.(); },
        onHoverEnter() { hover.value = true; },
        onHoverLeave() { hover.value = false; },
        onKey: disabled ? undefined : (event: KeyEvent) => props.onKey?.(event) || key(event),
        onClick: disabled ? undefined : click,
    };
    return {
        handlers, active, disabled,
        mark: disabled ? "×" : active ? "›" : hover.value ? "·" : " ",
        color: disabled ? undefined : hover.value ? "yellow" : props.color ?? "cyan",
    };
}

export type ButtonProps = ControlProps & {
    label?: string;
    children?: string | number | JSX.Element;
    onClick?: () => void;
};

export function Button(props: ButtonProps) {
    const control = useControl(props, event => {
        if (!activate(event)) return false;
        props.onClick?.();
        return true;
    }, props.onClick);
    const content = props.children ?? props.label ?? "";
    const style = { color: control.color, bold: control.active, inverse: control.active };
    return <clickable {...control.handlers} disabled={control.disabled}>
        {typeof content === "object" && !isSignal(content)
            ? <horizontal><text {...style}>{control.mark}[ </text>{content}<text {...style}> ]</text></horizontal>
            : <text {...style}>{control.mark}[ {content as string | number} ]</text>}
    </clickable>;
}

export type CheckboxProps = ControlProps & {
    label?: string;
    children?: string;
    checked?: boolean;
    defaultChecked?: boolean;
    onChange?: (checked: boolean) => void;
};

function Toggle(props: CheckboxProps & { switchStyle?: boolean }) {
    const [checked, change] = useValue(props.checked, props.defaultChecked ?? false, props.onChange);
    const toggle = () => change(!checked);
    const control = useControl(props, event => {
        if (!activate(event)) return false;
        toggle();
        return true;
    }, toggle);
    const icon = props.switchStyle ? (checked ? "─● ON " : "●─ OFF") : checked ? "[✓]" : "[ ]";
    return <clickable {...control.handlers}>
        <horizontal>
            <text color={control.color} bold={control.active}>{control.mark}{icon} </text>
            <text underline={control.active}>{props.children ?? props.label}</text>
        </horizontal>
    </clickable>;
}

export function Checkbox(props: CheckboxProps) { return <Toggle {...props} />; }
export function Switch(props: CheckboxProps) { return <Toggle {...props} switchStyle />; }

export type SliderProps = ControlProps & {
    value?: number; defaultValue?: number; onChange?: (value: number) => void;
    min?: number; max?: number; step?: number; width?: number;
};

export function Slider(props: SliderProps) {
    const min = read(props.min) ?? 0, max = Math.max(min, props.max ?? 100);
    const step = props.step && props.step > 0 ? Number(props.step) : 1;
    const width = Math.max(2, Math.floor(props.width ?? 16));
    const [raw, change] = useValue(props.value, props.defaultValue ?? min, props.onChange);
    const value = Math.min(max, Math.max(min, raw));
    const position = Math.round((value - min) / (max - min || 1) * (width - 1));
    const move = (n: number) => change(Math.min(max, Math.max(min, Number(n.toPrecision(12)))));
    const control = useControl(props, ({ key }) => {
        if (key === "Home") move(min);
        else if (key === "End") move(max);
        else if (key === "ArrowRight" || key === "ArrowUp") move(value + step);
        else if (key === "ArrowLeft" || key === "ArrowDown") move(value - step);
        else return false;
        return true;
    }, ({ localX }) => move(localX >= width ? max
        : min + Math.round((localX - 1) * (max - min) / (width - 1) / step) * step));
    return <clickable {...control.handlers}>
        <text color={control.color} bold={control.active}>{control.mark}{"━".repeat(position)}●{"─".repeat(width - position - 1)} {value}</text>
    </clickable>;
}

export type AccordionProps = ControlProps & {
    title: string; children?: Children;
    open?: boolean; defaultOpen?: boolean; onChange?: (open: boolean) => void;
};

export function Accordion(props: AccordionProps) {
    const [open, change] = useValue(props.open, props.defaultOpen ?? false, props.onChange);
    const toggle = () => change(!open);
    const control = useControl(props, event => {
        if (activate(event)) toggle();
        else if (event.key === "ArrowRight") change(true);
        else if (event.key === "ArrowLeft") change(false);
        else return false;
        return true;
    }, toggle);
    return <vertical>
        <clickable {...control.handlers}>
            <text color={control.color} bold={control.active}>{control.mark}{open ? "▾ " : "▸ "}{props.title}</text>
        </clickable>
        {open && <vertical padding={{ left: 3 }}>{props.children}</vertical>}
    </vertical>;
}

export type ScrollBoxProps = ControlProps & {
    height: number; width?: number; children?: Children;
    offset?: number; defaultOffset?: number; onScroll?: (offset: number) => void;
};

/** Scroll distances and the viewport height are measured in terminal rows. */
export function ScrollBox(props: ScrollBoxProps) {
    const content = useSignal(0);
    const [requested, change] = useValue(props.offset, props.defaultOffset ?? 0, props.onScroll);
    const height = Math.max(1, Math.floor(props.height));
    const limit = Math.max(0, content.value - height);
    const offset = Math.min(limit, Math.max(0, Math.floor(requested)));
    const scroll = (n: number) => change(Math.max(0, Math.min(limit, n)));
    const control = useControl(props, ({ key }) => {
        if (key === "Home") scroll(0);
        else if (key === "End") scroll(limit);
        else if (key === "ArrowUp") scroll(offset - 1);
        else if (key === "ArrowDown") scroll(offset + 1);
        else if (key === "PageUp") scroll(offset - height);
        else if (key === "PageDown") scroll(offset + height);
        else return false;
        return true;
    });
    return <vertical>
        <clickable {...control.handlers} width={props.width} height={height} scrollY={offset}
            onScrollLimit={(_, rows) => { content.value = rows; }}
            onWheel={control.disabled ? undefined : delta => scroll(offset + delta * 3)}>
            <vertical>{props.children}</vertical>
        </clickable>
        <text color={control.color}>{control.mark}{offset ? "↑" : "─"} {content.value ? offset + 1 : 0}–{Math.min(content.value, offset + height)} / {content} {offset < limit ? "↓" : "─"}</text>
    </vertical>;
}
