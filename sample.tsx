import { CreateSignal, CreateTUI, SetSignal, type Signal } from "./index";

const stages = [
    { name: "Type check", command: "bun check", work: "Checking type declarations" },
    { name: "Run tests", command: "bun test", work: "Running test suites" },
    { name: "Bundle", command: "bun build index.ts --outdir dist", work: "Bundling modules" },
    { name: "Package", command: "bun pm pack", work: "Creating the archive" },
];
const ticksPerStage = 10;
const duration = stages.length * ticksPerStage;
const interactive = process.stdout.isTTY && process.env.TERM !== "dumb";

// The timer and the mounted page share these writable signals.
const tick = CreateSignal(14);
const paused = CreateSignal(false);
const hovered = CreateSignal("");
const selected = CreateSignal(-1);
const lastClick = CreateSignal(0);
const build = CreateSignal({ id: 125, branch: "main" });

function restart() {
    tick.value = 0;
    SetSignal(build, { id: build.id + 1, branch: build.id % 2 ? "dev" : "main" });
}

function Progress({ fraction, width }: { fraction: Signal<number>; width: number }) {
    const cells = Math.max(0, width - 5);
    const filled = Math.floor(fraction * cells);
    return <text>{"█".repeat(filled)}{"░".repeat(cells - filled)} {Math.floor(fraction * 100).toString().padStart(3)}%</text>;
}

function Button({ id, label, action }: { id: string; label: string; action: () => void }) {
    return <clickable
        onHoverEnter={() => { hovered.value = id; }}
        onHoverLeave={() => { hovered.value = ""; }}
        onClick={({ duration }) => {
            lastClick.value = Math.round(duration);
            action();
        }}
    >
        <text>{hovered.derived(name => name === id ? "▶" : " ")}[{label}]</text>
    </clickable>;
}

function StageRow({ index, width, step }: { index: number; width: number; step: Signal<number> }) {
    const { name } = stages[index]!;
    const elapsed = step.derived(n => n - index * ticksPerStage);
    const progress = elapsed.derived(n => Math.max(0, Math.min(1, n / ticksPerStage)));
    const state = elapsed.derived(n => n >= ticksPerStage ? "done" : n < 0 ? "queued" : "running");
    const icon = state.derived(s => s === "done" ? "✓" : s === "queued" ? "·" : "◐◓◑◒"[step.value % 4]!);
    return <clickable
        onHoverEnter={() => { hovered.value = name; }}
        onHoverLeave={() => { hovered.value = ""; }}
        onClick={() => { selected.value = index; }}
    >
        <horizontal>
            <text>{hovered.derived(row => row === name ? "› " : "  ")}{icon} {name.padEnd(13)}</text>
            <text>{width >= 24 ? state.derived(s => s.padEnd(width >= 36 ? 9 : 7)) : ""}</text>
            {width >= 36 ? <Progress fraction={progress} width={width - 26} /> : <text />}
        </horizontal>
    </clickable>;
}

// Keep the build running underneath the dialog. The full-screen target catches
// outside clicks; the box background shields its interior from that target.
function StageDetails() {
    const index = selected.value;
    if (index < 0) return <></>;
    const stage = stages[index]!;
    const width = Math.min(46, process.stdout.columns || 80);
    const done = tick.derived(n => Math.max(0, Math.min(ticksPerStage, n - index * ticksPerStage)));
    const close = () => { selected.value = -1; };
    return <screen z={1} align={{ horizontal: "center", vertical: "middle" }}>
        <absolute><clickable onClick={close} /></absolute>
        <box width={width} padding={{ horizontal: 1 }} border={{ type: "double", color: "yellow" }}
            background={{ color: "black" }}>
            <vertical gap={width >= 38 && (process.stdout.rows || 24) >= 12 ? 1 : 0}>
                <text>{stage.name} · Build #{build.id}</text>
                <text>$ {stage.command}</text>
                <text>{() => done.value === ticksPerStage ? "Complete" : tick.value < index * ticksPerStage
                    ? "Waiting for previous stage" : paused.value ? "Paused" : stage.work}</text>
                <Progress fraction={done.derived(n => n / ticksPerStage)} width={width - 4} />
                <Button id="close" label="Close" action={close} />
            </vertical>
        </box>
    </screen>;
}

function BuildMonitor({ tick, build }: { tick: Signal<number>; build: Signal<{ id: number; branch: string }> }) {
    const width = Math.min(72, process.stdout.columns || 80);
    const height = process.stdout.rows || 24;
    const compact = width < 46 || height < 15;
    const step = tick.derived(n => Math.min(n, duration));
    const current = step.derived(n => Math.floor(n / ticksPerStage));
    const finished = step.derived(n => n === duration);

    return <>
        <screen align={{ horizontal: "center", vertical: "middle" }}>
            <vertical>
                {height < 12 ? <text> Build #{build.id} · {build.branch}</text> :
                <box width={width} border={{ type: "round", color: "cyan" }}>
                    <horizontal gap={2} padding={{ horizontal: 1 }}>
                        <text>{compact ? "CI" : "ClemTUI · Pipeline"}</text>
                        <text>Build #{build.id}</text>
                        <text>{build.branch}</text>
                    </horizontal>
                </box>}
                <box width={width} padding={{ horizontal: 1 }}
                    border={{ type: "line", color: finished.derived(done => done ? "green" : "cyan") }}>
                    <vertical gap={compact ? 0 : 1}>
                        <Progress fraction={step.derived(n => n / duration)} width={width - 4} />
                        <vertical>
                            {stages.map(({ name }, i) => (
                                <StageRow key={name} index={i} width={width - 4} step={step} />
                            ))}
                        </vertical>
                        <text>{current.derived(i => i === stages.length ? "Build complete" : `Stage ${i + 1} of ${stages.length}`)}
                            {interactive && !compact ? "  ·  Click a stage for details" : ""}</text>
                    </vertical>
                </box>
                {interactive ? (
                    <horizontal gap={1}>
                        <Button id="pause" label={paused.derived(p => p ? "Resume" : "Pause ")}
                            action={() => { paused.value = !paused.value; }} />
                        <Button id="restart" label="Restart" action={restart} />
                        <text>{width < 55 ? "Ctrl+C" : ["Ctrl+C to exit · Last click: ", lastClick, " ms"]}</text>
                    </horizontal>
                ) : <text>Simulated build</text>}
            </vertical>
        </screen>
        <StageDetails />
    </>;
}

const app = CreateTUI(BuildMonitor, { tick, build });
app.run(error => {
    console.error(error);
    process.exitCode = 1;
});

if (interactive) {
    // Let Ctrl+C end the session without the timer keeping Bun alive.
    setInterval(() => {
        if (paused.value) return;
        tick.value++;
        if (tick.value >= duration + 6) restart();
    }, 200).unref();
}
