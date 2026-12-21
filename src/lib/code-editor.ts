import type { KeyboardEvent } from 'react';

const TAB_INDENT = '  ';

export type TabIndentInput = {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly shiftKey: boolean;
  readonly indent?: string;
};

export type TabIndentResult = {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
};

/**
 * 在純文字程式碼編輯器中套用 Tab / Shift+Tab 雙空格縮排，
 * 支援單行遊標插入 2 空格以及多行選取批次縮排／反縮排。
 */
export function applyTabIndentation({
  text,
  selectionStart,
  selectionEnd,
  shiftKey,
  indent = TAB_INDENT,
}: TabIndentInput): TabIndentResult {
  const selectedText = text.slice(selectionStart, selectionEnd);

  if (!shiftKey && (selectionStart === selectionEnd || !selectedText.includes('\n'))) {
    const nextText = `${text.slice(0, selectionStart)}${indent}${text.slice(selectionEnd)}`;
    const nextCursor = selectionStart + indent.length;
    return {
      text: nextText,
      selectionStart: nextCursor,
      selectionEnd: nextCursor,
    };
  }

  const blockStart =
    selectionStart === 0 ? 0 : text.lastIndexOf('\n', selectionStart - 1) + 1;
  const effectiveEnd =
    selectionEnd > selectionStart && text[selectionEnd - 1] === '\n'
      ? selectionEnd - 1
      : selectionEnd;
  const blockEndIndex = text.indexOf('\n', effectiveEnd);
  const blockEnd = blockEndIndex === -1 ? text.length : blockEndIndex;

  const lines = text.slice(blockStart, blockEnd).split('\n');

  if (!shiftKey) {
    const indentedLines = lines.map((line) => `${indent}${line}`);
    const nextBlock = indentedLines.join('\n');
    return {
      text: `${text.slice(0, blockStart)}${nextBlock}${text.slice(blockEnd)}`,
      selectionStart: selectionStart + indent.length,
      selectionEnd: selectionEnd + indent.length * lines.length,
    };
  }

  let removedFromFirstLine = 0;
  let totalRemoved = 0;

  const unindentedLines = lines.map((line, index) => {
    let removeCount = 0;
    if (line.startsWith(indent)) {
      removeCount = indent.length;
    } else if (line.startsWith('\t')) {
      removeCount = 1;
    } else {
      while (removeCount < indent.length && line[removeCount] === ' ') {
        removeCount += 1;
      }
    }

    if (index === 0) {
      removedFromFirstLine = removeCount;
    }
    totalRemoved += removeCount;
    return line.slice(removeCount);
  });

  if (totalRemoved === 0) {
    return { text, selectionStart, selectionEnd };
  }

  const nextBlock = unindentedLines.join('\n');
  const nextSelectionStart = Math.max(blockStart, selectionStart - removedFromFirstLine);
  const nextSelectionEnd = Math.max(nextSelectionStart, selectionEnd - totalRemoved);

  return {
    text: `${text.slice(0, blockStart)}${nextBlock}${text.slice(blockEnd)}`,
    selectionStart: nextSelectionStart,
    selectionEnd: nextSelectionEnd,
  };
}

/**
 * 攔截 `<textarea>` 的 `Tab` / `Shift+Tab` 鍵事件，插入或移除 2 空格並精準保持遊標／選區位置。
 */
export function handleCodeEditorTabKeyDown(
  event: KeyboardEvent<HTMLTextAreaElement>,
  onUpdateText: (nextText: string) => void,
): void {
  if (
    event.key !== 'Tab' ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.nativeEvent.isComposing
  ) {
    return;
  }

  const textarea = event.currentTarget;
  if (textarea.readOnly || textarea.disabled) {
    return;
  }

  event.preventDefault();

  const result = applyTabIndentation({
    text: textarea.value,
    selectionStart: textarea.selectionStart ?? textarea.value.length,
    selectionEnd: textarea.selectionEnd ?? textarea.value.length,
    shiftKey: event.shiftKey,
  });

  if (result.text !== textarea.value) {
    onUpdateText(result.text);
  }

  requestAnimationFrame(() => {
    textarea.setSelectionRange(result.selectionStart, result.selectionEnd);
  });
}
