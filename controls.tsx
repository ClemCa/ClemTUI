/** @jsxImportSource clemtui */
import { CreateSignal, isSignal, SetSignal, unwrap, type WritableSignal } from "./signal";
import type { Children, JSX, SizeProps } from "./jsx-runtime";
import type { KeyEvent, Navigation } from "./keyboard";
import type { ClickEvent } from "./mouse";

export type ControlProps = {
    disabled?: boolean;
    autoFocus?: boolean;
    color?: string;
    navigation?: Navigation;
    onKey?: (event: KeyEvent) => boolean | void;
    onFocus?: () => void;
    onBlur?: () => void;
};

/** Primitive signal handles also satisfy the primitive prop types. */
export function read<T>(value: T): T {
    return isSignal(value) ? unwrap(value) as T : value;
}

export function bindValue<T>(local: WritableSignal<T>, provided: T | undefined, onChange?: (next: T) => void) {
    const value = provided === undefined ? unwrap(local) : read(provided);
    function change(next: T) {
        if (Object.is(value, next)) return;
        if (provided === undefined) SetSignal(local, next);
        onChange?.(next);
    }
    return { value, change };
}

export function activate({ key }: KeyEvent) { return key === "Enter" || key === " "; }

export function createControl() {
    const focused = CreateSignal(false), hover = CreateSignal(false);
    return function bind(props: ControlProps, key: (event: KeyEvent) => boolean | void, click?: (event: ClickEvent) => void) {
        const disabled = read(props.disabled) ?? false;
        const active = !disabled && focused.value;
        const hovered = !disabled && hover.value;
        const handlers = {
            focusable: !disabled, autoFocus: props.autoFocus,
            navigation: disabled ? undefined : props.navigation,
            onFocus() { focused.value = true; props.onFocus?.(); },
            onBlur() { focused.value = false; props.onBlur?.(); },
            onHoverEnter() { hover.value = true; },
            onHoverLeave() { hover.value = false; },
            onKey: disabled ? undefined : (event: KeyEvent) => props.onKey?.(event) || key(event),
            onClick: disabled ? undefined : click,
        };
        return {
            handlers, active, hovered, disabled,
            mark: disabled ? "×" : active ? "›" : hovered ? "·" : " ",
            color: disabled ? undefined : hovered ? "yellow" : props.color ?? "cyan",
        };
    };
}

export type ButtonProps = ControlProps & {
    label?: string;
    children?: string | number | JSX.Element;
    onClick?: () => void;
};

export function Button(_: ButtonProps) {
    const bind = createControl();
    return (props: ButtonProps) => {
        const control = bind(props, event => {
            if (!activate(event)) return false;
            props.onClick?.();
            return true;
        }, props.onClick);
        const content = props.children ?? props.label ?? "";
        const style = { color: control.color, bold: control.active, inverse: control.active, underline: control.hovered };
        return <clickable {...control.handlers} disabled={control.disabled}>
            {typeof content === "object" && !isSignal(content)
                ? <horizontal><text {...style}>{control.mark}[ </text>{content}<text {...style}> ]</text></horizontal>
                : <text {...style}>{control.mark}[ {content as string | number} ]</text>}
        </clickable>;
    };
}

export type CheckboxProps = ControlProps & {
    label?: string;
    children?: string;
    checked?: boolean;
    defaultChecked?: boolean;
    onChange?: (checked: boolean) => void;
};

type ToggleProps = CheckboxProps & { switchStyle?: boolean };
function Toggle(initial: ToggleProps) {
    const bind = createControl();
    const local = CreateSignal(read(initial.defaultChecked) ?? false);
    return (props: ToggleProps) => {
        const { value: checked, change } = bindValue(local, props.checked, props.onChange);
        const toggle = () => change(!checked);
        const control = bind(props, event => {
            if (!activate(event)) return false;
            toggle();
            return true;
        }, toggle);
        const icon = props.switchStyle ? (checked ? "─● ON " : "●─ OFF") : checked ? "[✓]" : "[ ]";
        return <clickable {...control.handlers}>
            <horizontal>
                <text color={control.color} bold={control.active}>{control.mark}{icon} </text>
                <text underline={control.active || control.hovered}>{props.children ?? props.label}</text>
            </horizontal>
        </clickable>;
    };
}

export function Checkbox(props: CheckboxProps) { return <Toggle {...props} />; }
export function Switch(props: CheckboxProps) { return <Toggle {...props} switchStyle />; }

export type SliderProps = ControlProps & {
    value?: number; defaultValue?: number; onChange?: (value: number) => void;
    min?: number; max?: number; step?: number; width?: number;
};

export function Slider(initial: SliderProps) {
    const bind = createControl();
    const local = CreateSignal(read(initial.defaultValue ?? initial.min) ?? 0);
    return (props: SliderProps) => {
        const min = read(props.min) ?? 0, max = Math.max(min, props.max ?? 100);
        const step = props.step && props.step > 0 ? Number(props.step) : 1;
        const width = Math.max(2, Math.floor(props.width ?? 16));
        const { value: raw, change } = bindValue(local, props.value, props.onChange);
        const value = Math.min(max, Math.max(min, raw));
        const position = Math.round((value - min) / (max - min || 1) * (width - 1));
        const move = (n: number) => change(Math.min(max, Math.max(min, Number(n.toPrecision(12)))));
        const control = bind(props, ({ key }) => {
            if (key === "Home") move(min);
            else if (key === "End") move(max);
            else if (key === "ArrowRight" && value < max) move(value + step);
            else if (key === "ArrowLeft" && value > min) move(value - step);
            else return false;
            return true;
        }, ({ localX }) => move(localX >= width ? max
            : min + Math.round((localX - 1) * (max - min) / (width - 1) / step) * step));
        return <clickable {...control.handlers}>
            <text color={control.color} bold={control.active} underline={control.hovered}>{control.mark}{"━".repeat(position)}●{"─".repeat(width - position - 1)} {value}</text>
        </clickable>;
    };
}

export type AccordionProps = ControlProps & {
    title: string; children?: Children;
    open?: boolean; defaultOpen?: boolean; onChange?: (open: boolean) => void;
};

export function Accordion(initial: AccordionProps) {
    const bind = createControl();
    const local = CreateSignal(read(initial.defaultOpen) ?? false);
    return (props: AccordionProps) => {
        const { value: open, change } = bindValue(local, props.open, props.onChange);
        const toggle = () => change(!open);
        const control = bind(props, event => {
            if (activate(event)) toggle();
            else if (event.key === "ArrowRight" && !open) change(true);
            else if (event.key === "ArrowLeft" && open) change(false);
            else return false;
            return true;
        }, toggle);
        return <vertical>
            <clickable {...control.handlers}>
                <text color={control.color} bold={control.active} underline={control.hovered}>{control.mark}{open ? "▾ " : "▸ "}{props.title}</text>
            </clickable>
            {open && <vertical padding={{ left: 3 }}>{props.children}</vertical>}
        </vertical>;
    };
}

export type ScrollBoxProps = ControlProps & SizeProps & {
    children?: Children;
    offset?: number; defaultOffset?: number; onScroll?: (offset: number) => void;
};

/** A fixed height counts content rows. Percentages and expansion size the whole pane. */
export function ScrollBox(initial: ScrollBoxProps) {
    const bind = createControl();
    const content = CreateSignal(0), limit = CreateSignal(0);
    const local = CreateSignal(read(initial.defaultOffset) ?? 0);
    return (props: ScrollBoxProps) => {
        const { value: requested, change } = bindValue(local, props.offset, props.onScroll);
        const { width, flexWidth, height, flexHeight, expand } = props;
        const horizontal = flexWidth === undefined ? { width } : { flexWidth };
        const vertical = height === undefined ? { flexHeight } : { height: Math.max(0, Math.floor(height)) + 1 };
        const sizeWidth = width !== undefined || flexWidth !== undefined || read(expand?.width);
        const sizeHeight = height !== undefined || flexHeight !== undefined || read(expand?.height);
        const page = content.value - limit.value;
        const offset = Math.min(limit.value, Math.max(0, Math.floor(requested)));
        const scroll = (n: number) => change(Math.max(0, Math.min(limit.value, n)));
        const control = bind(props, ({ key }) => {
            if (key === "Home") scroll(0);
            else if (key === "End") scroll(limit.value);
            else if (key === "ArrowUp" && offset > 0) scroll(offset - 1);
            else if (key === "ArrowDown" && offset < limit.value) scroll(offset + 1);
            else if (key === "PageUp") scroll(offset - page);
            else if (key === "PageDown") scroll(offset + page);
            else return false;
            return true;
        });
        return <vertical {...horizontal} {...vertical} expand={expand}>
            <clickable {...control.handlers} height={sizeHeight ? 0 : undefined}
                expand={{ width: sizeWidth, height: sizeHeight }} scrollY={offset}
                onScrollLimit={(max, rows) => { content.value = rows; limit.value = max; }}
                onWheel={control.disabled ? undefined : delta => scroll(offset + delta * 3)}>
                <vertical>{props.children}</vertical>
            </clickable>
            <vertical height={1}>
                <text color={control.color}>{control.mark}{offset ? "↑" : "─"} {content.value ? offset + 1 : 0}–{offset + page} / {content} {offset < limit.value ? "↓" : "─"}</text>
            </vertical>
        </vertical>;
    };
}
