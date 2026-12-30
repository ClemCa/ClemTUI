import { CreateTUI, type Signal, type TUIOptions } from "./index";
import type { JSX } from "./jsx-runtime";

// Compile-only checks: the page defines each prop's underlying type.
function check(count: Signal<number>, label: Signal<string>, state: Signal<{ count: number }>, view: JSX.Element) {
    const plain = (props: { count: number }) => view;
    const reactive = (props: { count: Signal<number> }) => view;
    CreateTUI(plain, { count: 1 });
    CreateTUI(plain, { count });
    CreateTUI(reactive, { count: 1 });
    CreateTUI(reactive, { count });
    CreateTUI(plain, state);
    const options: TUIOptions = { localHeight: 6 };
    CreateTUI(reactive, { count }, options);
    CreateTUI(plain, state, { localHeight: 1 });
    CreateTUI((props: Signal<{ count: number }>) => view, { count: 1 });
    CreateTUI((props: Signal<{ count: number }>) => view, state);
    CreateTUI((props: { count: Signal<number>; label: string }) => view, { count: 1, label });
    CreateTUI((props: { user: Signal<{ name: string }> }) => view, { user: { name: "Clem" } });
    // @ts-expect-error A number signal cannot be initialized with a string.
    CreateTUI(reactive, { count: "1" });
    // @ts-expect-error A string signal is incompatible with a numeric prop.
    CreateTUI(plain, { count: label });
    // @ts-expect-error A required prop cannot be omitted.
    CreateTUI(reactive, {});
    // @ts-expect-error The row count is a number.
    CreateTUI(plain, { count: 1 }, { localHeight: "6" });
}
