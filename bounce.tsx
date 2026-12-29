import {
    Alert, Badge, Button, Checkbox, CreateSignal, CreateTUI, ProgressBar, Slider, Switch,
} from "clemtui";

const interactive = process.stdout.isTTY && process.env.TERM !== "dumb";
const colors = ["cyan", "green", "yellow", "magenta", "blue", "red"];
const words = ["Orbit", "Pulse", "Echo", "Nova", "Comet", "Spark", "Wave", "Lunar"];
const count = CreateSignal(8);
const elapsed = CreateSignal(0);
const fps = CreateSignal("--");

// Fold a straight path onto the available cells. A slow frame can cross
// several walls; the reflected position still follows real elapsed time.
function bounce(distance: number, limit: number) {
    if (limit <= 0) return 0;
    return Math.round(limit - Math.abs(distance % (2 * limit) - limit));
}

type WidgetProps = { id: number; width: number; height: number };
function Widget(initial: WidgetProps) {
    const motion = {
        x: Math.random() * 2 * initial.width, y: Math.random() * 2 * initial.height,
        vx: 8 + Math.random() * 32, vy: 4 + Math.random() * 13,
    };
    let second = -1, value = 0, label = "", color = "";
    return ({ id, width, height }: WidgetProps) => {
        const w = Math.min(width, 18), h = Math.min(height, 3);
        const seconds = elapsed.value / 1000;
        const x = bounce(motion.x + seconds * motion.vx, width - w);
        const y = bounce(motion.y + seconds * motion.vy, height - h);
        if (second !== Math.floor(seconds)) {
            second = Math.floor(seconds);
            value = (value + 1 + Math.floor(Math.random() * 99)) % 100;
            label = `${words[Math.floor(Math.random() * words.length)]} ${value}`;
            color = colors[Math.floor(Math.random() * colors.length)]!;
        }
        const content = () => {
            switch (id % 7) {
                case 0: return <ProgressBar value={value} width={10} color={color} />;
                case 1: return <Button color={color}>{label}</Button>;
                case 2: return <Checkbox checked={value >= 50} color={color}>{label}</Checkbox>;
                case 3: return <Switch checked={value >= 50} color={color}>{label}</Switch>;
                case 4: return <Slider width={10} value={value} color={color} />;
                case 5: return <Alert tone={value >= 50 ? "success" : "warning"}>{label}</Alert>;
                default: return <Badge>{label}</Badge>;
            }
        };
        return <absolute x={x} y={y} width={w} height={h}>
            {h < 3 || w < 18 ? <text color={color} inverse>{label}</text> :
                <box width={w} height={h} border={{ type: "round", color }} background={{ color: "black" }}>
                    <horizontal align="center">{content()}</horizontal>
                </box>}
        </absolute>;
    };
}

const start = performance.now();
let sample = start, nextDouble = 5000, frames = 0;
let pending = false;
function nextFrame() {
    pending = false;
    const now = performance.now();
    const ms = now - start;
    frames++;
    if (now - sample >= 1000) {
        const rate = frames * 1000 / (now - sample);
        if (rate <= 1) {
            app.stop();
            console.log(`Bounce stopped: ${count.value} components · ${rate.toFixed(2)} FPS · ${(ms / 1000).toFixed(1)} s`);
            return;
        }
        fps.value = rate.toFixed(1);
        frames = 0;
        sample = now;
    }
    if (ms >= nextDouble) {
        count.value *= 2;
        nextDouble += 5000;
        frames = 0;
        sample = now;
    }
    elapsed.value = ms;
}

// The next turn measures a completed frame, including stdout backpressure.
function meter() {
    const ms = elapsed.value;
    if (interactive && !pending) {
        pending = true;
        setImmediate(() => {
            if (process.stdout.writableNeedDrain) process.stdout.once("drain", nextFrame);
            else nextFrame();
        });
    }
    return ` ${fps.value} FPS · ${count.value} components · ×2 in ${Math.ceil((nextDouble - ms) / 1000)}s `;
}

function Bounce() {
    const width = process.stdout.columns || 80, height = process.stdout.rows || 24;
    return <>
        <screen>
            <absolute y={1}>
                {Array.from({ length: count.value }, (_, id) =>
                    <Widget key={id} id={id} width={width} height={height - 1} />)}
            </absolute>
        </screen>
        <screen z={1}><absolute height={1}><text bold inverse color="cyan">{meter}</text></absolute></screen>
    </>;
}

const app = CreateTUI(Bounce, {});
app.run();
