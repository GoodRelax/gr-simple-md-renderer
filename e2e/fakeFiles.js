/**
 * Summary: The page script shall give the page files by name (window.__files): every handle of a name reads and writes the same file and notes it in the log, and the save dialog gives the file of window.__files.pick, or ends with AbortError when there is none.
 * Why: No test can drive the native save dialog, and a drop made by a script brings no file handle.
 */
export function installFakeFiles() {
  const state = { files: {}, log: [], pick: null, beforeClose: null };
  window.__files = state;
  const START = 1_000_000_000_000;
  const handleOf = (name) => ({
    kind: "file",
    name,
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
    async getFile() {
      state.log.push(`read ${name}`);
      const { text, at } = state.files[name];
      return new File([text], name, { lastModified: at });
    },
    async createWritable() {
      let written = "";
      return {
        async write(data) {
          written += typeof data === "string" ? data : new TextDecoder().decode(data);
        },
        async close() {
          if (state.beforeClose) await state.beforeClose(name);
          state.files[name] = { text: written, at: (state.files[name]?.at ?? START) + 1000 };
          state.log.push(`write ${name}`);
        },
        async abort() {},
      };
    },
  });
  window.showSaveFilePicker = async () => {
    if (!state.pick) throw new DOMException("The user aborted a request.", "AbortError");
    state.files[state.pick] ??= { text: "", at: START };
    return handleOf(state.pick);
  };
  DataTransferItem.prototype.getAsFileSystemHandle = async function () {
    const file = this.getAsFile();
    state.files[file.name] = { text: await file.text(), at: file.lastModified };
    return handleOf(file.name);
  };
}

/** Summary: The function shall write the file as another app does. */
export const writeOutside = (page, name, text) =>
  page.evaluate(
    ([fileName, written]) => {
      const file = window.__files.files[fileName];
      file.text = written;
      file.at += 60_000;
    },
    [name, text],
  );

/** Summary: The function shall choose the file that the next save dialogs give. */
export const pickFile = (page, name) => page.evaluate((fileName) => void (window.__files.pick = fileName), name);

export const textOfFile = (page, name) => page.evaluate((fileName) => window.__files.files[fileName].text, name);

/** Summary: The function shall return the reads and writes since forgetFileLog. */
export const fileLog = (page) => page.evaluate(() => window.__files.log);

export const forgetFileLog = (page) => page.evaluate(() => void (window.__files.log.length = 0));
