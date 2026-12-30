/** @jsxImportSource clemtui */
import { List, NavigationMenu, option, type ChoiceProps, type Option } from "./choices";
import { read, createControl, type ControlProps } from "./controls";
import { Dialog } from "./feedback";
import { CreateSignal, SetSignal } from "./signal";
import { TextInput } from "./input";
import type { Navigation } from "./keyboard";

export type TreeItem = { id: string; label: string; children?: readonly TreeItem[] };
export type TreeViewProps = ControlProps & {
    items: readonly TreeItem[];
    defaultExpanded?: readonly string[];
    height?: number;
    onSelect?: (id: string) => void;
};

/** Flatten just the expanded branches. Stable IDs preserve selection across moves. */
export function TreeView(initial: TreeViewProps) {
    const expanded = CreateSignal(new Set(read(initial.defaultExpanded)));
    const cursor = CreateSignal("");
    return ({ items, onSelect, onKey, ...props }: TreeViewProps) => {
        const rows: { value: string; label: string; branch: boolean }[] = [];
        function visit(items: readonly TreeItem[], depth: number) {
            for (const { id, label, children } of items) {
                const branch = !!children?.length;
                const icon = !branch ? "·" : expanded.has(id) ? "▾" : "▸";
                rows.push({ value: id, label: `${"  ".repeat(depth)}${icon} ${label}`, branch });
                if (branch && expanded.has(id)) visit(children, depth + 1);
            }
        }
        visit(read(items), 0);
        function toggle(id: string) {
            const next = new Set(expanded);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            SetSignal(expanded, next);
        }
        return <List {...props} options={rows}
            onNavigate={id => { cursor.value = id; }}
            onKey={event => {
                if (onKey?.(event)) return true;
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
                const row = rows.find(row => row.value === cursor.value) ?? rows[0];
                if (!row?.branch || expanded.has(row.value) !== (event.key === "ArrowLeft")) return false;
                toggle(row.value);
                return true;
            }}
            onSelect={id => {
                if (rows.find(row => row.value === id)?.branch) toggle(id);
                else onSelect?.(id);
            }} />;
    };
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function cell(value: string | number, width: number, right?: boolean) {
    const text = Bun.stripANSI(String(value)).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
    let result = "", remaining = width;
    for (const { segment } of graphemes.segment(text)) {
        const size = Bun.stringWidth(segment);
        if (size > remaining) break;
        remaining -= size;
        result += segment;
    }
    const spaces = " ".repeat(remaining);
    return right ? spaces + result : result + spaces;
}

export type TableColumn = { label: string; width: number; right?: boolean };
export type TableRow = { id: string; cells: readonly (string | number)[] };
export type TableProps = Omit<ChoiceProps, "options"> & {
    columns: readonly TableColumn[];
    rows: readonly TableRow[];
    sortable?: boolean;
};

type HeaderProps = { column: TableColumn; direction: string; sort?: () => void };
function Header(_: HeaderProps) {
    const bind = createControl();
    return ({ column, direction, sort }: HeaderProps) => {
        const control = bind({ disabled: !sort }, ({ key }) => {
            if (key !== "Enter" && key !== " ") return false;
            sort?.();
            return true;
        }, sort);
        const width = Math.max(1, Math.floor(column.width));
        const mark = control.active && width > direction.length ? "›" : "";
        const label = mark + cell(column.label, Math.max(0, width - mark.length - direction.length), column.right) + direction;
        if (!sort) return <text bold color="cyan">{label}</text>;
        return <clickable {...control.handlers}>
            <text color={control.color} bold inverse={control.active} underline={control.hovered}>{label}</text>
        </clickable>;
    };
}

export function Table(_: TableProps) {
    const sort = CreateSignal({ column: -1, order: 1 });
    return ({ columns, rows, sortable, ...props }: TableProps) => {
        const index = sort.column.value, order = sort.order.value;
        const data = read(rows);
        const ordered = index < 0 || !read(sortable) ? data : data.toSorted((a, b) => {
            const x = a.cells[index] ?? "", y = b.cells[index] ?? "";
            return order * (typeof x === "number" && typeof y === "number" ? x - y
                : String(x).localeCompare(String(y), undefined, { numeric: true }));
        });
        return <vertical>
            <horizontal padding={{ left: 3 }} gap={2}>
                {columns.map((column, i) => <Header key={i} column={column}
                    direction={read(sortable) && index === i ? order > 0 ? "↑" : "↓" : ""}
                    sort={read(sortable) && !read(props.disabled) ? () => SetSignal(sort, {
                        column: i, order: index === i ? -order : 1,
                    }) : undefined} />)}
            </horizontal>
            <List {...props} options={ordered.map(row => ({
                value: row.id,
                label: columns.map((col, i) => cell(row.cells[i] ?? "", Math.max(1, Math.floor(col.width)), col.right)).join("  "),
            }))} />
        </vertical>;
    };
}

export type CommandPaletteProps = {
    options: readonly Option[];
    navigation?: Navigation;
    title?: string;
    onSelect: (value: string) => void;
    onClose: () => void;
};

export function CommandPalette(_: CommandPaletteProps) {
    const query = CreateSignal(""), current = CreateSignal("");
    return ({ options, title = "Commands", navigation, onSelect, onClose }: CommandPaletteProps) => {
        const matches = read(options).map(option).filter(item => item.label.toLowerCase().includes(query.value.toLowerCase()));
        const enabled = matches.filter(item => !read(item.disabled));
        const index = Math.max(0, enabled.findIndex(item => item.value === current.value));
        const active = enabled[index];
        const width = Math.min(process.stdout.columns || 80, 52);
        function choose(value: string) { onSelect(value); onClose(); }
        return <Dialog title={title} width={width} navigation={navigation} onClose={onClose}>
            <TextInput autoFocus placeholder="Search commands" width={width - 7} value={query}
                onChange={value => { query.value = value; current.value = ""; }}
                onKey={({ key }) => {
                    if (key !== "ArrowDown" && key !== "ArrowUp") return false;
                    const next = index + (key === "ArrowDown" ? 1 : -1);
                    current.value = enabled[Math.min(enabled.length - 1, Math.max(0, next))]?.value ?? "";
                    return true;
                }}
                onSubmit={() => { if (active) choose(active.value); }} />
            <NavigationMenu options={matches} height={Math.max(1, Math.min(7, (process.stdout.rows || 24) - 9))}
                value={active?.value ?? ""} empty="No matching commands"
                onNavigate={id => { current.value = id; }} onSelect={choose} />
        </Dialog>;
    };
}
