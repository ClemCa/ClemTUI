import { List, NavigationMenu, option, type ChoiceProps, type Option } from "./choices";
import { read, useControl, type ControlProps } from "./controls";
import { Dialog } from "./feedback";
import { useSignal, useState } from "./hooks";
import { TextInput } from "./input";

export type TreeItem = { id: string; label: string; children?: readonly TreeItem[] };
export type TreeViewProps = ControlProps & {
    items: readonly TreeItem[];
    defaultExpanded?: readonly string[];
    height?: number;
    onSelect?: (id: string) => void;
};

/** Flatten just the expanded branches. Stable IDs preserve selection across moves. */
export function TreeView({ items, defaultExpanded = [], onSelect, onKey, ...props }: TreeViewProps) {
    const [expanded, setExpanded] = useState(() => new Set(defaultExpanded));
    const cursor = useSignal("");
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
        setExpanded(next);
    }
    return <List {...props} options={rows}
        onNavigate={id => { cursor.value = id; }}
        onKey={event => {
            if (onKey?.(event)) return true;
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
            const row = rows.find(row => row.value === cursor.value) ?? rows[0];
            if (row?.branch && expanded.has(row.value) === (event.key === "ArrowLeft")) toggle(row.value);
            return true;
        }}
        onSelect={id => {
            if (rows.find(row => row.value === id)?.branch) toggle(id);
            else onSelect?.(id);
        }} />;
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

function Header({ column, direction, sort }: { column: TableColumn; direction: string; sort?: () => void }) {
    const control = useControl({ disabled: !sort }, ({ key }) => {
        if (key !== "Enter" && key !== " ") return false;
        sort?.();
        return true;
    }, sort);
    const width = Math.max(1, Math.floor(column.width));
    const mark = control.active && width > direction.length ? "›" : "";
    const label = mark + cell(column.label, Math.max(0, width - mark.length - direction.length), column.right) + direction;
    if (!sort) return <text bold color="cyan">{label}</text>;
    return <clickable {...control.handlers}>
        <text color={control.color} bold inverse={control.active}>{label}</text>
    </clickable>;
}

export function Table({ columns, rows, sortable, ...props }: TableProps) {
    const [sort, setSort] = useState({ column: -1, order: 1 });
    const data = read(rows);
    const ordered = sort.column < 0 || !read(sortable) ? data : data.toSorted((a, b) => {
        const x = a.cells[sort.column] ?? "", y = b.cells[sort.column] ?? "";
        return sort.order * (typeof x === "number" && typeof y === "number" ? x - y
            : String(x).localeCompare(String(y), undefined, { numeric: true }));
    });
    return <vertical>
        <horizontal padding={{ left: 3 }} gap={2}>
            {columns.map((column, i) => <Header key={i} column={column}
                direction={read(sortable) && sort.column === i ? sort.order > 0 ? "↑" : "↓" : ""}
                sort={read(sortable) && !read(props.disabled) ? () => setSort({
                    column: i, order: sort.column === i ? -sort.order : 1,
                }) : undefined} />)}
        </horizontal>
        <List {...props} options={ordered.map(row => ({
            value: row.id,
            label: columns.map((col, i) => cell(row.cells[i] ?? "", Math.max(1, Math.floor(col.width)), col.right)).join("  "),
        }))} />
    </vertical>;
}

export type CommandPaletteProps = {
    options: readonly Option[];
    title?: string;
    onSelect: (value: string) => void;
    onClose: () => void;
};

export function CommandPalette({ options, title = "Commands", onSelect, onClose }: CommandPaletteProps) {
    const query = useSignal(""), current = useSignal("");
    const matches = read(options).map(option).filter(item => item.label.toLowerCase().includes(query.value.toLowerCase()));
    const enabled = matches.filter(item => !item.disabled);
    const index = Math.max(0, enabled.findIndex(item => item.value === current.value));
    const active = enabled[index];
    const width = Math.min(process.stdout.columns || 80, 52);
    function choose(value: string) { onSelect(value); onClose(); }
    return <Dialog title={title} width={width} onClose={onClose}>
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
            onChange={id => { current.value = id; }} onSelect={choose} />
    </Dialog>;
}
