// 键盘输入：用 tt.showKeyboard 唤起，通过 onKeyboardConfirm 取回 value。
type KeyboardConfirmCallback = (res: { value: string }) => void;

let activeResolve: ((value: string | null) => void) | null = null;
let activeListener: KeyboardConfirmCallback | null = null;

function finish(value: string | null): void {
  if (activeListener !== null) {
    tt.offKeyboardConfirm(activeListener);
    activeListener = null;
  }
  const resolve = activeResolve;
  activeResolve = null;
  tt.hideKeyboard();
  if (resolve !== null) {
    resolve(value);
  }
}

/** 唤起键盘输入一行文本；确认返回输入值，取消或失败返回 null。同时只允许一个输入进行中。 */
export function promptText(defaultValue: string, maxLength: number): Promise<string | null> {
  if (activeResolve !== null) {
    return Promise.resolve(null);
  }
  return new Promise<string | null>((resolve) => {
    activeResolve = resolve;
    const listener: KeyboardConfirmCallback = (res) => {
      finish(res.value);
    };
    activeListener = listener;
    tt.onKeyboardConfirm(listener);
    tt.showKeyboard({
      defaultValue,
      maxLength,
      multiple: false,
      confirmHold: false,
      confirmType: "done",
      success: () => {
        // 键盘已唤起，等确认回调。
      },
      fail: () => {
        finish(null);
      },
    });
  });
}
