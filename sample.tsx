import {
    Accordion, Alert, Badge, Button, Checkbox, CommandPalette, CreateTUI, Dialog, Divider,
    ProgressBar, ScrollBox, Select, Slider, StatusBar, Switch, Table, Tabs, TextInput,
    CreateSignal, CreateToasts, SetSignal,
} from "clemtui";

type Task = { id: string; title: string; crew: string; hours: number; urgent: boolean; done: boolean };
const crews = ["Site", "Food", "Arts"];
const initial: Task[] = [
    { id: "1", title: "Hang lanterns", crew: "Site", hours: 3, urgent: true, done: false },
    { id: "2", title: "Print vendor maps", crew: "Arts", hours: 1, urgent: false, done: true },
    { id: "3", title: "Confirm food trucks", crew: "Food", hours: 2, urgent: true, done: false },
    { id: "4", title: "Test stage lights", crew: "Site", hours: 2, urgent: false, done: false },
    { id: "5", title: "Paint entrance sign", crew: "Arts", hours: 4, urgent: false, done: true },
    { id: "6", title: "Label allergens", crew: "Food", hours: 1, urgent: true, done: false },
    { id: "7", title: "Mark stall numbers", crew: "Site", hours: 2, urgent: false, done: true },
    { id: "8", title: "Book jazz trio", crew: "Arts", hours: 1, urgent: false, done: true },
    { id: "9", title: "Stock water stations", crew: "Food", hours: 2, urgent: false, done: false },
    { id: "10", title: "Set up first aid", crew: "Site", hours: 1, urgent: true, done: false },
    { id: "11", title: "Arrange flower carts", crew: "Arts", hours: 3, urgent: false, done: false },
    { id: "12", title: "Collect ice boxes", crew: "Food", hours: 1, urgent: false, done: false },
];

type EditorProps = { task: Task; close: () => void; save: (task: Task) => void };
function Editor({ task }: EditorProps) {
    const title = CreateSignal(task.title);
    const crew = CreateSignal(task.crew);
    const hours = CreateSignal(task.hours);
    const urgent = CreateSignal(task.urgent);
    const done = CreateSignal(task.done);
    return ({ close, save }: EditorProps) => {
        const valid = !!title.value.trim();
        const submit = () => {
            if (valid) save({ id: task.id, title: title.value.trim(), crew: crew.value,
                hours: hours.value, urgent: urgent.value, done: done.value });
        };
        return <Dialog title={task.id ? "Edit task" : "New task"} width={48} onClose={close}>
            <TextInput autoFocus placeholder="Task title" width={32} maxLength={40}
                value={title} onChange={s => { title.value = s; }} onSubmit={submit} />
            <Tabs options={crews} value={crew} onChange={s => { crew.value = s; }} />
            <horizontal gap={1}>
                <text>Hours</text>
                <Slider min={1} max={8} value={hours} onChange={n => { hours.value = n; }} />
            </horizontal>
            <horizontal gap={1}>
                <Checkbox checked={urgent} onChange={v => { urgent.value = v; }}>Urgent</Checkbox>
                <Checkbox checked={done} onChange={v => { done.value = v; }}>Done</Checkbox>
            </horizontal>
            <Button disabled={!valid} onClick={submit}>Save task</Button>
        </Dialog>;
    };
}

function Summary({ tasks, width, height }: { tasks: Task[]; width: number; height: number }) {
    const remaining = tasks.filter(task => !task.done);
    return <vertical gap={height >= 11 ? 1 : 0}>
        {crews.map(crew => {
            const group = tasks.filter(task => task.crew === crew);
            const done = group.filter(task => task.done).length;
            return <horizontal key={crew} gap={1}>
                <text bold color="cyan">{crew}</text>
                <ProgressBar value={done} max={group.length} width={width - 18} />
                <text>{done}/{group.length}</text>
            </horizontal>;
        })}
        {height >= 7 && <Alert tone={remaining.length ? "info" : "success"}>
            {remaining.length ? `${remaining.reduce((n, task) => n + task.hours, 0)} hours of work left` : "Ready to open!"}
        </Alert>}
        <Accordion title="Urgent tasks">
            <ScrollBox width={width - 3} height={Math.max(1, height - (height >= 11 ? 10 : 6))}>
                {remaining.some(task => task.urgent)
                    ? remaining.filter(task => task.urgent).map(task => <text key={task.id}>{task.crew} · {task.title}</text>)
                    : <text>None outstanding</text>}
            </ScrollBox>
        </Accordion>
    </vertical>;
}

function Planner() {
    const records = CreateSignal(new Map(initial.map(task => [task.id, task])));
    const log = CreateSignal(["Planning session started", `Imported ${initial.length} market tasks`]);
    let next = initial.length + 1;
    const page = CreateSignal("Tasks");
    const query = CreateSignal("");
    const crew = CreateSignal("All");
    const openOnly = CreateSignal(false);
    const selected = CreateSignal("1");
    const listFocused = CreateSignal(false);
    const editing = CreateSignal("");
    const deleting = CreateSignal("");
    const palette = CreateSignal(false);
    const closePalette = () => { palette.value = false; };
    const { notify, dismiss, Toasts } = CreateToasts();
    let lastToast: number | undefined;
    const reset = () => { query.value = ""; crew.value = "All"; openOnly.value = false; };
    const create = () => { editing.value = "new"; };
    const edit = (id: string) => { editing.value = id; };
    const remove = (id: string) => { deleting.value = id; };

    return () => {
        const width = Math.min(process.stdout.columns || 80, 96);
        const height = Math.min(process.stdout.rows || 24, 30);
        const small = height < 14, wide = width >= 76 && height >= 19;
        const gap = height >= 21 ? 1 : 0;
        const inner = width - (small ? 0 : 4);
        const rows = height - (small ? 4 : 6) - 4 * gap;
        const tasks = Array.from(records.values());
        const draft = editing.value === "new" ? { id: "", title: "", crew: crew.value === "All" ? "Site" : crew.value,
            hours: 1, urgent: false, done: false } : records.get(editing.value);
        const removing = records.get(deleting.value);

        const complete = tasks.filter(task => task.done).length;
        const matches = tasks.filter(task => (!openOnly.value || !task.done)
            && (!wide || crew.value === "All" || task.crew === crew.value)
            && task.title.toLowerCase().includes(query.value.toLowerCase()));
        const current = matches.find(task => task.id === selected.value) ?? matches[0];
        function record(action: string, task: Task) {
            SetSignal(log, [`${action} · ${task.title}`, ...log.map(line => line.value)].slice(0, 100));
            if (lastToast !== undefined) dismiss(lastToast);
            if (wide) lastToast = notify(`${action} task #${task.id}`, "success", 1300);
        }
        function save(task: Task) {
            const saved = task.id ? task : { ...task, id: String(next++) };
            SetSignal(records, task.id ? new Map(records).set(task.id, saved) : new Map([[saved.id, saved], ...records]));
            record(task.id ? "Updated" : "Added", saved);
            edit("");
            reset();
            selected.value = saved.id;
            page.value = "Tasks";
        }
        function toggle() {
            if (!current) return;
            SetSignal(records, new Map(records).set(current.id, { ...current, done: !current.done }));
            record(current.done ? "Reopened" : "Completed", current);
        }
        const commands = [
            { label: "New task", run: create },
            { label: "Clear filters", run: reset },
            { label: "Delete selected task", disabled: !current || page.value !== "Tasks", run: () => remove(current!.id) },
            ...["Tasks", "Crews", "Log"].map(name => ({ label: `Show ${name}`, run: () => { page.value = name; } })),
        ];
        const tableWidth = inner - (wide ? 26 : 0);
        const board = <vertical>
            <horizontal gap={1}>
                <TextInput width={Math.min(28, inner - 21)} value={query} placeholder="Find a task"
                    onChange={s => { query.value = s; }} onCancel={reset} />
                <Switch checked={openOnly} onChange={v => { openOnly.value = v; }}>Open only</Switch>
            </horizontal>
            {gap > 0 && <Divider width={inner} color="cyan" />}
            <horizontal gap={2}>
                <Table sortable height={Math.max(1, rows - 3 - gap)} empty="No matching tasks"
                    value={current?.id ?? ""} onNavigate={id => { selected.value = id; }}
                    onFocus={() => { listFocused.value = true; }}
                    onBlur={() => { listFocused.value = false; }}
                    onKey={({ key }) => {
                        if (key !== " ") return false;
                        toggle();
                        return true;
                    }}
                    onSelect={edit}
                    columns={[{ label: "Task", width: tableWidth - 16 }, { label: "Crew", width: 5 },
                        { label: "Hrs", width: 4, right: true }]}
                    rows={matches.map(task => ({ id: task.id, cells: [
                        `${task.done ? "✓" : task.urgent ? "!" : "·"} ${task.title}`, task.crew, task.hours,
                    ] }))} />
                {wide && <vertical>
                    <text bold color="cyan">Crew filter</text>
                    <Select options={["All", ...crews]} value={crew} onChange={s => { crew.value = s; }} />
                    <Divider width={24} />
                    {current ? <vertical>
                        <Badge tone={current.done ? "success" : current.urgent ? "warning" : "info"}>
                            {current.done ? "Done" : current.urgent ? "Urgent" : "Open"}
                        </Badge>
                        <text>{current.crew} · {current.hours}h</text>
                        <Button onClick={() => edit(current.id)}>Edit task</Button>
                        <Button color="red" onClick={() => remove(current.id)}>Delete task</Button>
                    </vertical> : <Button onClick={reset}>Clear filters</Button>}
                </vertical>}
            </horizontal>
        </vertical>;
        const body = page.value === "Tasks" ? board : page.value === "Crews"
            ? <Summary tasks={tasks} width={inner} height={rows} />
            : <ScrollBox height={rows - 1} width={inner}>
                {log.map((line, i) => <text key={log.length - i} color={i === 0 ? "green" : undefined}>{line}</text>)}
            </ScrollBox>;
        return <>
            <screen align={{ horizontal: "center", vertical: "middle" }}>
                <vertical gap={gap}>
                    <horizontal gap={1}>
                        <Badge>Night Market</Badge>
                        <text bold>{complete}/{tasks.length} done</text>
                        <ProgressBar value={complete} max={tasks.length} width={Math.max(2, width - 34)} />
                    </horizontal>
                    <Tabs options={["Tasks", "Crews", "Log"]} value={page} onChange={s => { page.value = s; }} />
                    {small ? body : <box width={width} height={rows + 2} padding={{ horizontal: 1 }}
                        border={{ type: "round", color: "cyan" }}>{body}</box>}
                    <horizontal gap={1}>
                        <Button onClick={create}>New</Button>
                        <Button disabled={!current || page.value !== "Tasks"} onClick={toggle}>
                            {current?.done ? "Undo" : "Done"}
                        </Button>
                        <Button onClick={() => { palette.value = true; }}>Commands</Button>
                        {width >= 60 && <text>{matches.length} matching</text>}
                    </horizontal>
                    <StatusBar>{listFocused.value
                        ? width >= 64 ? "Task list   ↑↓ Move   Enter Edit   Space Toggle   Ctrl+C Exit" : "Task list · ↑↓ Move · Enter Edit · ^C"
                        : width >= 64 ? "Tab: focus   Enter: edit   Space: toggle   Ctrl+C: exit" : "Tab · Arrows · Enter · Ctrl+C"}</StatusBar>
                </vertical>
            </screen>
            {draft && <Editor key={draft.id} task={draft} close={() => edit("")} save={save} />}
            {removing && <Dialog title="Delete task?" onClose={() => remove("")} confirmLabel="Delete" onConfirm={() => {
                const remaining = new Map(records);
                remaining.delete(removing.id);
                SetSignal(records, remaining);
                record("Deleted", removing);
                remove("");
            }}>{removing.title}</Dialog>}
            {palette.value && <CommandPalette options={commands.map(({ label, disabled }) => ({ label, value: label, disabled }))}
                onClose={closePalette} onSelect={label => commands.find(item => item.label === label)?.run()} />}
            {wide && <Toasts />}
        </>;
    };
}

CreateTUI(Planner, {}).run();
