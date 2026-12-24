import { signal } from '@angular/core';

export function createSuccessNotice() {
    const message = signal('');
    let timer: ReturnType<typeof setTimeout> | undefined;

    function clear() {
        clearTimeout(timer);
        timer = undefined;
        message.set('');
    }

    return {
        message: message.asReadonly(),
        show(text: string) {
            clearTimeout(timer);
            message.set(text);
            timer = setTimeout(clear, 3000);
        },
        clear,
    };
}
