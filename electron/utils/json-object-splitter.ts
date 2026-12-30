const OPEN = 0x7b; // {
const CLOSE = 0x7d; // }
const QUOTE = 0x22; // "
const BACKSLASH = 0x5c;

/**
 * Cuts a text that arrives in pieces into the JSON objects it holds, one after
 * another, as `kubectl get --watch -o json` prints them.
 *
 * It looks at each character once, whatever the size of the object, and a
 * brace inside a string is a character like any other.
 */
export class JsonObjectSplitter {
  /** The object that has begun and not ended, without the piece at hand. */
  private begun: string[] = [];
  private depth = 0;
  private inString = false;
  /** The character before was a backslash that escapes this one. */
  private escaped = false;

  /** The objects that end in `text`, as text. */
  push(text: string): string[] {
    const objects: string[] = [];
    let start = 0;

    for (let i = 0; i < text.length; i++) {
      const char = text.charCodeAt(i);
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (char === BACKSLASH) this.escaped = true;
        else if (char === QUOTE) this.inString = false;
      } else if (this.depth > 0 && char === QUOTE) {
        this.inString = true;
      } else if (char === OPEN) {
        if (this.depth === 0) start = i;
        this.depth++;
      } else if (char === CLOSE && this.depth > 0) {
        this.depth--;
        if (this.depth === 0) {
          this.begun.push(text.slice(start, i + 1));
          objects.push(this.begun.join(''));
          this.begun = [];
        }
      }
    }

    if (this.depth > 0) this.begun.push(text.slice(start));
    return objects;
  }
}
