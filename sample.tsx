import { CreateSignal, CreateTUI, SetSignal, type Signal } from "./index";

const stages = ["Type check", "Run tests", "Bundle", "Package"];
const ticksPerStage = 10;
const duration = stages.length * ticksPerStage;
const interactive = process.stdout.isTTY && process.env.TERM !== "dumb";

// Keep state outside the page: each update rebuilds the JSX tree.
const tick = CreateSignal(14);
const paused = CreateSignal(false);
const hovered = CreateSignal(false);
const lastClick = CreateSignal(0);
const build = CreateSignal({ id: 125, branch: "main" });

function Progress({ fraction, width }: { fraction: number; width: number }) {
    const filled = Math.floor(fraction * width);
    return <text>{"█".repeat(filled)}{"░".repeat(width - filled)} {Math.floor(fraction * 100)}%</text>;
}

function BuildMonitor({ tick, build }: { tick: Signal<number>; build: Signal<{ id: number; branch: string }> }) {
    const width = Math.min(60, process.stdout.columns || 80);
    const compact = width < 32 || (process.stdout.rows || 24) < 14;
    const step = Math.min(tick.value, duration);
    const current = Math.floor(step / ticksPerStage);
    const finished = step === duration;
    const spinner = "◐◓◑◒"[tick.value % 4];

    return (
        <screen align={{ horizontal: "center", vertical: "middle" }}>
            <vertical>
                <box width={width} border={{ type: "round", color: "cyan" }}>
                    <horizontal gap={2} padding={{ horizontal: 1 }}>
                        <text>{compact ? "CI" : "ClemTUI"}</text>
                        <text>Build #{build.id}</text>
                        <text>{build.branch}</text>
                    </horizontal>
                </box>
                <box width={width} padding={{ horizontal: 1 }} border={{ type: "line", color: finished ? "green" : "cyan" }}>
                    <vertical gap={compact ? 0 : 1}>
                        <Progress fraction={step / duration} width={Math.max(1, width - 9)} />
                        <vertical>
                            {stages.map((name, i) => (
                                <horizontal gap={compact ? 1 : 2}>
                                    <text>{i < current ? "✓" : i === current ? spinner : "·"}</text>
                                    <text>{name.padEnd(12)}</text>
                                    <text>{compact ? "" : i < current ? "done" : i === current ? "running" : "queued"}</text>
                                </horizontal>
                            ))}
                        </vertical>
                        <text>{finished ? "Build complete" : `Stage ${current + 1} of ${stages.length}`}</text>
                    </vertical>
                </box>
                {interactive ? (
                    <horizontal gap={2}>
                        <clickable
                            onHoverEnter={() => { hovered.value = true; }}
                            onHoverLeave={() => { hovered.value = false; }}
                            onClick={({ duration }) => {
                                paused.value = !paused.value;
                                lastClick.value = Math.round(duration);
                            }}
                        >
                            <text>{hovered.value ? "▶" : " "}{paused.value ? "[Resume]" : "[Pause ]"}</text>
                        </clickable>
                        <text>{compact ? "Ctrl+C" : `Ctrl+C to exit · Last click: ${lastClick} ms`}</text>
                    </horizontal>
                ) : <text>Simulated build</text>}
            </vertical>
        </screen>
    );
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
        if (tick.value >= duration + 6) {
            tick.value = 0;
            SetSignal(build, { id: build.id + 1, branch: build.id % 2 ? "dev" : "main" });
        }
    }, 200).unref();
}
