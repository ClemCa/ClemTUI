import { activate, read, createControl, bindValue, type ControlProps } from "./controls";
import { CreateSignal } from "./signal";
import type { Children } from "./jsx-runtime";

export type Option = string | { value: string; label: string; disabled?: boolean; content?: Children };
export function option(item: Option) {
    return typeof item === "string" ? { label: item, value: item, disabled: false, content: undefined } : item;
}
export type ChoiceProps = ControlProps & {
    options: readonly Option[];
    value?: string;
    defaultValue?: string;
    onChange?: (value: string) => void;
    onSelect?: (value: string) => void;
    onNavigate?: (value: string) => void;
    empty?: string;
    height?: number;
};

type Mode = "tabs" | "menu" | "radio" | "list" | "select";

/** One tab stop per group; option identity follows its value across filters. */
type GroupProps = ChoiceProps & { mode: Mode };
function Choices(initial: GroupProps) {
    const bind = createControl();
    const first = read(initial.options).map(option).find(item => !read(item.disabled));
    const local = CreateSignal(read(initial.defaultValue) ?? first?.value ?? "");
    const cursor = CreateSignal<string | undefined>(undefined);
    const expanded = CreateSignal(false);
    return (props: GroupProps) => {
        const { mode } = props;
        const options = read(props.options).map(option);
        const enabled = options.filter(item => !read(item.disabled));
        const { value: selected, change } = bindValue(local, props.value, props.onChange);
        const horizontal = mode === "tabs", dropdown = mode === "select";
        const open = dropdown && expanded.value && !read(props.disabled);
        const follows = mode !== "list" && !dropdown;
        const chosen = enabled.find(item => item.value === selected) ?? enabled[0];
        const current = (!follows && (!dropdown || open) && enabled.find(item => item.value === cursor.value)) || chosen;
        const page = Math.max(1, Math.floor(props.height ?? (dropdown ? 5 : options.length)));
        const index = current ? options.indexOf(current) : 0;
        const start = horizontal ? 0 : Math.max(0, Math.min(options.length - page, index - Math.floor(page / 2)));
        const visible = horizontal ? options : options.slice(start, start + page);

        function select(item = current) {
            if (!item || read(item.disabled) || read(props.disabled)) return;
            cursor.value = item.value;
            props.onNavigate?.(item.value);
            change(item.value);
            props.onSelect?.(item.value);
            expanded.value = false;
        }
        function move(next: number) {
            const item = enabled[Math.max(0, Math.min(enabled.length - 1, next))];
            if (!item) return;
            cursor.value = item.value;
            props.onNavigate?.(item.value);
            if (follows || (dropdown && !open)) change(item.value);
        }
        function toggle() {
            cursor.value = chosen?.value ?? "";
            expanded.value = !open;
        }
        const position = current ? enabled.indexOf(current) : 0;
        const control = bind({ ...props, disabled: read(props.disabled) || !enabled.length,
            onBlur() { expanded.value = false; props.onBlur?.(); },
        }, event => {
            const { key } = event;
            if (key === "Home") move(0);
            else if (key === "End") move(enabled.length - 1);
            else if (key === "PageUp") move(position - page);
            else if (key === "PageDown") move(position + page);
            else if (key === "ArrowDown" || key === "ArrowRight") move(position + 1);
            else if (key === "ArrowUp" || key === "ArrowLeft") move(position - 1);
            else if (key === "Escape" && open) toggle();
            else if (activate(event)) {
                if (dropdown && !open) toggle();
                else select();
            } else return false;
            return true;
        });

        const rows = visible.map(item => {
            const selected = chosen === item, active = current === item;
            const disabled = control.disabled || read(item.disabled);
            const mark = disabled ? "×" : active ? control.mark : " ";
            const prefix = mode === "radio" ? (selected ? "(●) " : "( ) ")
                : horizontal ? (selected ? "[ " : "  ") : selected ? "◆ " : "  ";
            return <clickable key={item.value} onClick={disabled ? undefined : () => select(item)}>
                <text color={disabled ? undefined : active || selected ? control.color : undefined}
                    inverse={control.active && active} bold={selected}>
                    {mark}{prefix}{item.label}{horizontal ? (selected ? " ]" : "  ") : ""}
                </text>
            </clickable>;
        });
        const empty = <text>  {props.empty ?? "No options"}</text>;
        const body = <vertical>
            {rows.length ? rows : empty}
            {options.length > page && <text color={control.color}>  {start + 1}–{start + visible.length} / {options.length}</text>}
        </vertical>;
        return <vertical>
            <clickable {...control.handlers} onWheel={control.disabled || horizontal ? undefined : delta => move(position + delta)}>
                {horizontal ? <horizontal>{rows.length ? rows : empty}</horizontal>
                    : dropdown ? <vertical>
                        <clickable onClick={control.disabled ? undefined : toggle}>
                            <text color={control.color} bold={control.active}>{control.mark}[ {chosen?.label ?? props.empty ?? "No options"} {open ? "▴" : "▾"} ]</text>
                        </clickable>
                        {open && body}
                    </vertical> : body}
            </clickable>
            {(horizontal || mode === "menu") && chosen?.content}
        </vertical>;
    };
}

export function Tabs(props: ChoiceProps) { return <Choices {...props} mode="tabs" />; }
export function NavigationMenu(props: ChoiceProps) { return <Choices {...props} mode="menu" />; }
export function RadioGroup(props: ChoiceProps) { return <Choices {...props} mode="radio" />; }
export function Select(props: ChoiceProps) { return <Choices {...props} mode="select" />; }
export function List(props: ChoiceProps) { return <Choices {...props} mode="list" />; }

export type MultiSelectProps = Omit<ChoiceProps, "value" | "defaultValue" | "onChange"> & {
    value?: readonly string[];
    defaultValue?: readonly string[];
    onChange?: (values: string[]) => void;
};

export function MultiSelect(initial: MultiSelectProps) {
    const local = CreateSignal<readonly string[]>(read(initial.defaultValue) ?? []);
    return ({ options, value, defaultValue, onChange, onSelect, ...props }: MultiSelectProps) => {
        const { value: selected, change } = bindValue(local, value, values => onChange?.([...values]));
        const checked = new Set(selected);
        return <List {...props} options={read(options).map(option).map(item => ({
            ...item, label: `${checked.has(item.value) ? "[✓]" : "[ ]"} ${item.label}`,
        }))} onSelect={id => {
            change(checked.has(id) ? selected.filter(value => value !== id) : [...selected, id]);
            onSelect?.(id);
        }} />;
    };
}
