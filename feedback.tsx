/** @jsxImportSource clemtui */
import { Button, read } from "./controls";
import { CreateSignal, SetSignal } from "./signal";
import type { Children, OnDispose, SizeProps } from "./jsx-runtime";
import type { Navigation } from "./keyboard";

const tones = {
    info: { color: "cyan", icon: "i" },
    success: { color: "green", icon: "✓" },
    warning: { color: "yellow", icon: "!" },
    error: { color: "red", icon: "×" },
};
export type Tone = keyof typeof tones;

export function Badge({ children, tone = "info" }: { children: string; tone?: Tone }) {
    return <text color={tones[read(tone)].color} bold inverse> {children} </text>;
}

export function Alert({ children, tone = "info" }: { children: string; tone?: Tone }) {
    const { color, icon } = tones[read(tone)];
    return <text color={color} bold>[{icon}] {children}</text>;
}

export function Divider({ width = 24, color }: { width?: number; color?: string }) {
    return <text color={color}>{"─".repeat(Math.max(0, Math.floor(width)))}</text>;
}

export function Panel({ title, children, color = "cyan", ...size }: SizeProps & {
    title?: string; children?: Children; color?: string;
}) {
    return <box {...size} padding={{ horizontal: 1 }} border={{ type: "round", color }}>
        <vertical>
            {!!read(title) && <text color={color} bold>{title}</text>}
            {children}
        </vertical>
    </box>;
}

export function StatusBar({ children, color = "cyan" }: { children: string; color?: string }) {
    return <text color={color} inverse> {children} </text>;
}

export function ProgressBar({ value, max = 100, width = 20, color = "green" }: {
    value: number; max?: number; width?: number; color?: string;
}) {
    const fraction = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
    const size = Math.max(0, Math.floor(width)), filled = Math.round(fraction * size);
    return <text color={color}>{"█".repeat(filled)}{"░".repeat(size - filled)} {String(Math.round(fraction * 100)).padStart(3)}%</text>;
}

type SpinnerProps = { label?: string; interval?: number; color?: string };
export function Spinner(_: SpinnerProps, onDispose: OnDispose) {
    const frame = CreateSignal(0);
    let timer: ReturnType<typeof setInterval> | undefined;
    let delay = 0;
    onDispose(() => clearInterval(timer));
    return ({ label, interval = 100, color = "cyan" }: SpinnerProps) => {
        if (read(interval) !== delay) {
            clearInterval(timer);
            delay = read(interval);
            if (delay > 0 && process.stdout.isTTY && process.env.TERM !== "dumb") {
                timer = setInterval(() => { frame.value = (frame.value + 1) % 4; }, delay);
            }
        }
        return <text color={color}>{() => "◐◓◑◒"[frame.value]} {label}</text>;
    };
}

export type ToastProps = {
    message: string;
    tone?: Tone;
    duration?: number;
    onDismiss?: () => void;
};

/** Mount a new keyed toast for each notification. Zero duration makes it sticky. */
export function Toast(_: ToastProps, onDispose: OnDispose) {
    const dismissed = CreateSignal(false);
    let callback: ToastProps["onDismiss"];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = 0;
    onDispose(() => clearTimeout(timer));
    function dismiss() {
        if (dismissed.value) return;
        clearTimeout(timer);
        SetSignal(dismissed, true);
        callback?.();
    }
    return ({ message, tone = "info", duration = 3000, onDismiss }: ToastProps) => {
        if (dismissed.value) return null;
        callback = onDismiss;
        if (read(duration) !== delay) {
            clearTimeout(timer);
            delay = read(duration);
            if (delay > 0) timer = setTimeout(dismiss, delay).unref();
        }
        return <clickable onClick={dismiss}>
            <box border={{ type: "round", color: tones[read(tone)].color }} background={{ color: "black" }}
                padding={{ horizontal: 1 }}>
                <Alert tone={tone}>{message}</Alert>
            </box>
        </clickable>;
    };
}

export function CreateToasts() {
    let next = 0;
    const items = CreateSignal(new Map<number, ToastProps>());
    function dismiss(id: number) {
        const remaining = new Map(items);
        if (remaining.delete(id)) SetSignal(items, remaining);
    }
    function notify(message: string, tone: Tone = "info", duration = 3000) {
        const id = next++;
        SetSignal(items, new Map(items).set(id, { message, tone, duration }));
        return id;
    }
    function Toasts() {
        return <screen z={100} align={{ horizontal: "right", vertical: "bottom" }}>
            <vertical>{Array.from(items, ([id, props]) =>
                <Toast key={id} {...props} onDismiss={() => dismiss(id)} />)}</vertical>
        </screen>;
    }
    return { notify, dismiss, Toasts };
}

export type DialogProps = SizeProps & {
    title: string;
    navigation?: Navigation;
    children?: Children;
    onClose: () => void;
    onConfirm?: () => void;
    confirmLabel?: string;
};

/** Render alongside the app screen. The modal target contains the keyboard focus. */
export function Dialog({ title, children, width, flexWidth, navigation, onClose, onConfirm,
    confirmLabel = "Confirm", ...size }: DialogProps) {
    const horizontal = flexWidth === undefined ? { width: Math.min(width ?? 42, process.stdout.columns || 80) } : { flexWidth };
    return <screen z={50} align={{ horizontal: "center", vertical: "middle" }}>
        <absolute><clickable onClick={onClose} /></absolute>
        <clickable modal navigation={navigation} onKey={({ key }) => {
            if (key !== "Escape") return false;
            onClose();
            return true;
        }}>
            <box {...horizontal} {...size} padding={{ horizontal: 1 }}
                border={{ type: "double", color: "cyan" }} background={{ color: "black" }}>
                <vertical gap={(process.stdout.rows || 24) < 12 ? 0 : 1}>
                    <text bold color="cyan">{title}</text>
                    <vertical>{children}</vertical>
                    <horizontal gap={1}>
                        {!!onConfirm && <Button onClick={onConfirm}>{confirmLabel}</Button>}
                        <Button onClick={onClose}>{onConfirm ? "Cancel" : "Close"}</Button>
                    </horizontal>
                </vertical>
            </box>
        </clickable>
    </screen>;
}
