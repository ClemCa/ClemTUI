import {
    Accordion, Alert, Badge, Button, Checkbox, CommandPalette, CreateTUI, Dialog, Divider, List,
    MultiSelect, NavigationMenu, Panel, ProgressBar, RadioGroup, ScrollBox, Select, Slider, Spinner,
    StatusBar, Switch, Table, Tabs, TextInput, TreeView,
    CreateSignal, CreateToasts, SetSignal,
} from "clemtui";

const tasks = [
    "Check declarations", "Test keyboard navigation", "Inspect focus order", "Review the changelog",
    "Build the package", "Verify the archive", "Update the documentation", "Publish the release",
];
const entries = Array.from({ length: 32 }, (_, i) =>
    `${String(i + 1).padStart(2, "0")}  ${tasks[i % tasks.length]}`);

function Gallery() {
    const page = CreateSignal("Form");
    const name = CreateSignal("ClemTUI");
    const channel = CreateSignal("Stable");
    const tests = CreateSignal(true);
    const volume = CreateSignal(65);
    const dialog = CreateSignal(false);
    const palette = CreateSignal(false);
    const menu = CreateSignal("Mode");
    const query = CreateSignal("");
    const done = CreateSignal(new Set([tasks[0]!]));
    const { notify, Toasts } = CreateToasts();
    const save = () => { dialog.value = true; };
    const close = () => { dialog.value = false; };
    const closePalette = () => { palette.value = false; };
    function toggle(task: string) {
        const next = new Set(done);
        if (!next.delete(task)) next.add(task);
        SetSignal(done, next);
    }

    return () => {
        const width = Math.min(process.stdout.columns || 80, 66);
        const height = process.stdout.rows || 24;
        const compact = width < 58 || height < 21;
        const short = height < 14;
        const filters = tasks.filter(task => task.toLowerCase().includes(query.value.toLowerCase()));
        const bar = Math.max(6, Math.min(20, width - 18));
        const form = <vertical gap={compact || height < 24 ? 0 : 1}>
            <TextInput label={short ? undefined : "Workspace"} value={name} width={bar + 3}
                placeholder="Project name" onChange={value => { name.value = value; }} onSubmit={save} />
            <Select options={["Stable", "Preview", "Nightly"]} value={channel}
                onChange={value => { channel.value = value; }} />
            <Checkbox checked={tests} onChange={value => { tests.value = value; }}>Run tests first</Checkbox>
            <Switch defaultChecked>Notifications</Switch>
            {!short && <Accordion title="Advanced">
                <Slider value={volume} width={bar} step={5} onChange={value => { volume.value = value; }} />
            </Accordion>}
            <horizontal gap={1}>
                <Button onClick={save} disabled={!name.value.trim()}>Save</Button>
                <Button color="yellow" onClick={() => notify("Connection ready", "success")}>Test</Button>
            </horizontal>
        </vertical>;
        const views = {
            Mode: <RadioGroup options={["Automatic", "Manual"]} />,
            Files: <TreeView defaultExpanded={["src"]} items={[
                { id: "src", label: "src", children: [
                    { id: "index", label: "index.ts" }, { id: "layout", label: "layout.ts" },
                ] },
                { id: "readme", label: "README.md" },
            ]} onSelect={id => notify(`Selected ${id}`)} />,
            Builds: <Table sortable columns={[{ label: "Build", width: 9 }, { label: "Tests", width: 7, right: true }]}
                rows={[{ id: "121", cells: ["#121", 81] }, { id: "122", cells: ["#122", 93] },
                    { id: "123", cells: ["#123", 87] }]} />,
            Targets: <MultiSelect options={["Windows", "macOS", "Linux"]} defaultValue={["Windows"]} />,
        };
        const pages = {
            Form: form,
            Tasks: <vertical gap={compact ? 0 : 1}>
                <TextInput placeholder="Filter tasks" width={bar + 3} value={query}
                    onChange={value => { query.value = value; }} onCancel={() => { query.value = ""; }} />
                <List height={Math.max(1, Math.min(6, height - (short ? 6 : compact ? 11 : 14)))}
                    options={filters.map(task => ({ value: task, label: `${done.has(task) ? "[✓]" : "[ ]"} ${task}` }))}
                    onSelect={toggle}
                    empty="No matching tasks" />
                <ProgressBar value={done.size} max={tasks.length} width={bar} />
            </vertical>,
            Menu: <vertical gap={compact ? 0 : 1}>
                <horizontal gap={compact ? 1 : 5}>
                    <NavigationMenu options={Object.keys(views)} value={menu} onChange={id => { menu.value = id; }} />
                    {views[menu.value as keyof typeof views]}
                </horizontal>
                {!short && <Divider width={bar + 3} />}
                <Button onClick={() => { palette.value = true; }}>Commands</Button>
                {!compact && <Alert tone="info">Tab to enter a view · Enter to activate</Alert>}
            </vertical>,
            Log: <vertical gap={compact ? 0 : 1}>
                <Spinner label="Checking workspace" />
                <ScrollBox height={Math.max(1, Math.min(8, height - (short ? 5 : 11)))} width={width - 5}>
                    <selectable>{entries.map(line => <text key={line}>{line}</text>)}</selectable>
                </ScrollBox>
                {!short && <Alert tone="success">Connected</Alert>}
            </vertical>,
        };
        const current = page.value as keyof typeof pages;
        const body = pages[current];
        const preview = <vertical gap={height < 24 ? 0 : 1} padding={{ left: 3 }}>
            <text color="cyan" bold>Release summary</text>
            <Divider width={21} />
            <text>Channel   {channel}</text>
            <text>Tests     {tests.value ? "Enabled" : "Skipped"}</text>
            <text>Volume    {volume}%</text>
            <ProgressBar value={volume} width={16} />
            <Alert tone={name.value.trim() ? "success" : "warning"}>{name.value.trim() ? "Ready to save" : "Name required"}</Alert>
        </vertical>;
        return <>
            <screen align={{ horizontal: "center", vertical: "middle" }}>
                <vertical gap={compact ? 0 : 1}>
                    {!short && <horizontal gap={2}>
                        <Badge>ClemTUI</Badge>
                        <text bold>Component gallery</text>
                    </horizontal>}
                    <Tabs options={Object.keys(pages)} value={page} onChange={value => { page.value = value; }} />
                    {short ? body : <Panel width={width}>
                        <horizontal gap={3}>
                            {body}
                            {!compact && current === "Form" && preview}
                        </horizontal>
                    </Panel>}
                    <StatusBar>{current === "Log" ? (compact ? "Drag · Ctrl+C copy · Esc" : "Drag: select   Ctrl+C: copy or exit   Esc: clear")
                        : compact ? "Tab · Arrows · Enter · Ctrl+C" : "Tab: focus   ↑↓←→: move   Enter: select   Ctrl+C: exit"}</StatusBar>
                </vertical>
            </screen>
            {dialog.value && <Dialog title="Save settings?" onClose={close} confirmLabel="Save" onConfirm={() => {
                close();
                notify("Settings saved", "success");
            }}>
                <text>{name} · {channel}</text>
                <text>{tests.value ? "Tests enabled" : "Tests skipped"}</text>
            </Dialog>}
            {palette.value && <CommandPalette options={Object.keys(pages)} onClose={closePalette}
                onSelect={id => { page.value = id; }} />}
            <Toasts />
        </>;
    };
}

CreateTUI(Gallery, {}).run();
