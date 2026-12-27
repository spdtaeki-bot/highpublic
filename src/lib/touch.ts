/** 손가락으로 쓰는 기기인지. 이런 기기에서는 입력칸에 초점을 주면 키보드가 화면을 가린다. */
export function isTouchDevice(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
}

export function focusWithoutKeyboard(element: HTMLElement | null | undefined) {
  if (!isTouchDevice()) element?.focus();
}
