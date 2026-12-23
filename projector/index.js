(() => {
  function sortByName(a, b) {
    if (a.name === b.name) {
      return 0;
    }
    return a.name < b.name ? -1 : 1;
  }

  // Trim stray whitespace and drop duplicates that only differed by it (or are repeated URLs).
  function normalizeEntries(list) {
    const seen = new Set();
    return list
      .map(({ name, url }) => ({ name: String(name).trim(), url: String(url).trim() }))
      .filter(({ name, url }) => name && url && (seen.has(url) ? false : seen.add(url)))
      .sort(sortByName);
  }

  function getEntries() {
    try {
      const storageString = localStorage.getItem(storageKey);
      if (storageString) {
        return normalizeEntries(JSON.parse(storageString));
      }
      return [];
    } catch (e) {
      return [];
    }
  }

  function setEntries() {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify(entries.sort(sortByName))
      );
    } catch (e) {}
  }

  function createEntry(entry) {
    const { name, url } = entry;

    const li = document.createElement("li");
    li.classList.add("entry");
    li.dataset.name = name;
    li.dataset.url = url;
    entryList.append(li);

    const buttons = document.createElement("nav");
    buttons.classList.add("buttons");
    li.append(buttons);

    const upButton = document.createElement("button");
    upButton.classList.add("up");
    upButton.innerHTML = "⬆️";
    buttons.append(upButton);

    const trashButton = document.createElement("button");
    trashButton.classList.add("delete");
    trashButton.innerHTML = "🗑";
    buttons.append(trashButton);

    const downButton = document.createElement("button");
    downButton.classList.add("down");
    downButton.innerHTML = "⬇️";
    buttons.append(downButton);

    const urlButton = document.createElement("button");
    urlButton.classList.add("select");
    urlButton.innerText = name;
    li.append(urlButton);

    const iframe = document.createElement("img"); // 'iframe'
    iframe.src = url;
    li.append(iframe);
  }

  const googleDriveUrlRegExp =
    /^https:\/\/drive.google.com\/file\/d\/([^\/]+)\/view\?usp=(share_link|drive_link)$/;
  const staticWikiaNoCookieNetRegExp = /^https:\/\/static.wikia.nocookie.net\//;

  function loadUrl() {
    const name = nameInput.value.trim();
    let url = urlInput.value.trim();
    if (!name || !url) {
      alert("Missing a value");
      return;
    }
    let matches = url.match(googleDriveUrlRegExp);
    if (matches && matches.length > 1) {
      // url = `https://drive.google.com/uc?id=${matches[1]}`;
      url = `https://drive.usercontent.google.com/download?id=${matches[1]}`;
    } else {
      matches = url.match(staticWikiaNoCookieNetRegExp);
      if (matches) {
        url = url.replace(
          "static.wikia.nocookie.net",
          "vignette.wikia.nocookie.net"
        );
      }
    }
    const entry = { name, url };
    hideRing();
    preview.src = url;
    const match = entries.find(({ url: u }) => u === url);
    if (match) {
      if (match.name !== name) {
        entries.splice(entries.indexOf(match), 1, entry);
        setEntries();
        entryList.innerHTML = "";
        entries.forEach(createEntry);
      }
    } else {
      entries.push(entry);
      entries.sort(sortByName);
      setEntries();
      entryList.innerHTML = "";
      entries.forEach(createEntry);
    }
    entrySearch.value = name;
    const target = getProjectedWindow();
    if (target) {
      target.postMessage({ type: "projector", url });
    }
    const thumb = Array.from(entryList.querySelectorAll("img")).find((img) => img.getAttribute("src") === url);
    if (thumb) {
      thumb.scrollIntoView();
    }
  }

  function findEntry(target) {
    const parent = target.classList.contains("entry")
      ? target
      : target.closest(".entry");
    return {
      parent,
      name: parent ? parent.dataset.name : null,
      url: parent ? parent.dataset.url : null,
    };
  }

  function loadEntry(target) {
    const { parent, name, url } = findEntry(target);
    if (!parent) {
      return;
    }
    nameInput.value = name;
    urlInput.value = url;
    loadUrl();
  }

  // ---- Autocomplete / dropdown for saved entries ----
  let visibleOptions = [];
  let activeIndex = -1;

  function renderOptions(filter) {
    const text = filter.trim().toLowerCase();
    visibleOptions = entries.filter(({ name }) => name.toLowerCase().includes(text));
    entryOptions.innerHTML = "";
    visibleOptions.forEach(({ name, url }, i) => {
      const li = document.createElement("li");
      li.id = `entryOption${i}`;
      li.setAttribute("role", "option");
      li.dataset.index = i;
      li.title = url;
      const at = text ? name.toLowerCase().indexOf(text) : -1;
      if (at >= 0) {
        li.append(name.slice(0, at));
        const mark = document.createElement("mark");
        mark.textContent = name.slice(at, at + text.length);
        li.append(mark, name.slice(at + text.length));
      } else {
        li.textContent = name;
      }
      entryOptions.append(li);
    });
    if (!visibleOptions.length) {
      const li = document.createElement("li");
      li.className = "empty";
      li.setAttribute("role", "presentation");
      li.textContent = entries.length ? "No matches" : "No saved entries yet";
      entryOptions.append(li);
    }
    setActive(visibleOptions.length && text ? 0 : -1);
  }

  function setActive(index) {
    activeIndex = index;
    Array.from(entryOptions.querySelectorAll('[role="option"]')).forEach((li, i) => {
      li.setAttribute("aria-selected", String(i === index));
      if (i === index) {
        li.scrollIntoView({ block: "nearest" });
      }
    });
    if (index >= 0) {
      entrySearch.setAttribute("aria-activedescendant", `entryOption${index}`);
    } else {
      entrySearch.removeAttribute("aria-activedescendant");
    }
  }

  function openOptions(filter) {
    renderOptions(filter);
    entryOptions.hidden = false;
    entrySearch.setAttribute("aria-expanded", "true");
  }

  function closeOptions() {
    entryOptions.hidden = true;
    entrySearch.setAttribute("aria-expanded", "false");
    entrySearch.removeAttribute("aria-activedescendant");
  }

  function chooseOption(index) {
    const choice = visibleOptions[index];
    if (!choice) {
      return;
    }
    nameInput.value = choice.name;
    urlInput.value = choice.url;
    entrySearch.value = choice.name;
    closeOptions();
    loadUrl();
  }

  function removeEntry(target) {
    const { parent, url } = findEntry(target);
    if (!parent) {
      return;
    }
    parent.remove();
    entries.splice(
      entries.findIndex(({ url: u }) => u === url),
      1
    );
    setEntries();
  }

  function moveEntry(target, direction) {
    const { parent: entryElement, url } = findEntry(target);
    if (!entryElement) {
      return;
    }
    const parent = entryElement.parentNode;
    const elementIndex = Array.from(parent.children).indexOf(entryElement);
    entryElement.remove();
    parent.insertBefore(
      entryElement,
      parent.children[elementIndex + direction]
    );
    const arrayIndex = entries.findIndex(({ url: u }) => u === url);
    const [entry] = entries.splice(arrayIndex, 1);
    entries.splice(arrayIndex + direction, 0, entry);
    setEntries();
  }

  function delegatedClickHandlers(event) {
    const { target } = event;

    if (target.classList.contains("delete")) {
      removeEntry(target);
      return;
    }
    if (target.classList.contains("up")) {
      moveEntry(target, -1);
      return;
    }
    if (target.classList.contains("down")) {
      moveEntry(target, 1);
      return;
    }
    loadEntry(target);
  }

  const nameInput = document.getElementById("name");
  const urlInput = document.getElementById("url");
  const loadButton = document.getElementById("load");
  const preview = document.getElementById("selectionPreview");
  const pointerRing = document.getElementById("pointerRing");
  const entryList = document.getElementById("entryList");
  const entrySearch = document.getElementById("entrySearch");
  const entryOptions = document.getElementById("entryOptions");
  const saveFileButton = document.getElementById("saveFile");
  const loadFileButton = document.getElementById("loadFile");
  const loadFileInput = document.getElementById("loadFileInput");

  // ---- Pointer ring: hold the mouse down on the preview to point at a spot; the projector shows it too ----
  // Positions are sent as fractions (0-1) of the picture itself, so they land in the same place however
  // large each window draws it. The ring's size is also a fraction of the picture.
  const RING_FRACTION = 0.1;
  let pointing = false;

  // The area the picture really occupies inside an object-fit: contain <img> (excluding the letterbox bars).
  function pictureRect(img) {
    const box = img.getBoundingClientRect();
    if (!img.naturalWidth || !img.naturalHeight) {
      return null;
    }
    const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
    const width = img.naturalWidth * scale;
    const height = img.naturalHeight * scale;
    return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height };
  }

  function pointOnPicture(event) {
    const rect = pictureRect(preview);
    if (!rect) {
      return null;
    }
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    return x < 0 || x > 1 || y < 0 || y > 1 ? null : { x, y };
  }

  function sendPointer(pointer) {
    if (projectedWindow && !projectedWindow.closed) {
      projectedWindow.postMessage({ type: "projector", pointer });
    }
  }

  function showRing(point) {
    const rect = pictureRect(preview);
    const parent = preview.parentElement.getBoundingClientRect();
    const size = Math.max(24, Math.min(rect.width, rect.height) * RING_FRACTION);
    pointerRing.style.width = pointerRing.style.height = `${size}px`;
    pointerRing.style.left = `${rect.left - parent.left + point.x * rect.width}px`;
    pointerRing.style.top = `${rect.top - parent.top + point.y * rect.height}px`;
    pointerRing.hidden = false;
    sendPointer(point);
  }

  function hideRing() {
    if (!pointing && pointerRing.hidden) {
      return;
    }
    pointing = false;
    pointerRing.hidden = true;
    sendPointer(null);
  }

  preview.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    const point = pointOnPicture(event);
    if (!point) {
      return;
    }
    event.preventDefault();
    pointing = true;
    showRing(point);
  });
  preview.addEventListener("pointermove", (event) => {
    if (!pointing) {
      return;
    }
    const point = event.pointerType === "mouse" && !(event.buttons & 1) ? null : pointOnPicture(event);
    if (point) {
      showRing(point);
    } else {
      hideRing();
    }
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((type) => preview.addEventListener(type, hideRing));
  window.addEventListener("resize", hideRing);

  // ---- Save / load the saved entries to / from a file ----
  const FILE_TYPES = [{ description: "Projector entries (JSON)", accept: { "application/json": [".json"] } }];
  const DEFAULT_FILE_NAME = "projector-entries.json";

  // Chrome/Edge offer real file dialogs (showSaveFilePicker / showOpenFilePicker); other browsers fall back
  // to a download and a file <input>, and the browser decides how to prompt.
  async function saveEntriesToFile() {
    const json = JSON.stringify(entries, null, 2);
    try {
      if (window.showSaveFilePicker) {
        const handle = await window.showSaveFilePicker({ suggestedName: DEFAULT_FILE_NAME, types: FILE_TYPES });
        const writable = await handle.createWritable();
        await writable.write(json);
        await writable.close();
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        link.download = DEFAULT_FILE_NAME;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
    } catch (e) {
      if (e.name !== "AbortError") {
        alert(`Could not save the file: ${e.message}`);
      }
    }
  }

  function replaceEntries(list) {
    entries.length = 0;
    entries.push(...list);
    setEntries();
    entryList.innerHTML = "";
    entries.forEach(createEntry);
    entrySearch.value = "";
  }

  function applyLoadedText(text) {
    let list;
    try {
      list = JSON.parse(text);
      if (!Array.isArray(list) || !list.every((e) => e && typeof e.name === "string" && typeof e.url === "string")) {
        throw new Error("not a list of { name, url } entries");
      }
    } catch (e) {
      alert(`That file is not a valid projector entries file (${e.message}).`);
      return;
    }
    const loaded = normalizeEntries(list);
    if (entries.length && !confirm(`Replace your ${entries.length} saved entries with the ${loaded.length} in this file?`)) {
      return;
    }
    replaceEntries(loaded);
  }

  async function loadEntriesFromFile() {
    if (!window.showOpenFilePicker) {
      loadFileInput.click();
      return;
    }
    try {
      const [handle] = await window.showOpenFilePicker({ types: FILE_TYPES, multiple: false });
      applyLoadedText(await (await handle.getFile()).text());
    } catch (e) {
      if (e.name !== "AbortError") {
        alert(`Could not read the file: ${e.message}`);
      }
    }
  }

  const storageKey = "projectorEntries";
  const entries = getEntries();
  setEntries(); // write back the cleaned list (trimmed, de-duplicated)
  entries.forEach(createEntry);

  // The projected popup can be blocked by the browser (it is opened without a click on page load)
  // or closed later, so look it up each time and reopen it on demand (a Load click is a user gesture).
  let projectedWindow = null;
  function getProjectedWindow() {
    if (!projectedWindow || projectedWindow.closed) {
      projectedWindow = window.open(
        "projectorWindow.html",
        "projected",
        "popup,left=0,top=0,location=no,toolbar=no,menubar=no,scrollbars=no,resizable=yes"
      );
    }
    return projectedWindow;
  }
  getProjectedWindow();

  [nameInput, urlInput].forEach((input) =>
    input.addEventListener("keyup", (event) => {
      if (event.key === "Enter") {
        loadUrl();
      }
    })
  );
  saveFileButton.addEventListener("click", saveEntriesToFile);
  loadFileButton.addEventListener("click", loadEntriesFromFile);
  loadFileInput.addEventListener("change", async () => {
    const [file] = loadFileInput.files;
    loadFileInput.value = ""; // so choosing the same file again still fires "change"
    if (file) {
      applyLoadedText(await file.text());
    }
  });
  loadButton.addEventListener("click", loadUrl);
  document.body.addEventListener("click", delegatedClickHandlers);
  // Opening the list shows everything; typing narrows it.
  entrySearch.addEventListener("focus", () => {
    entrySearch.select();
    openOptions("");
  });
  entrySearch.addEventListener("click", () => {
    if (entryOptions.hidden) {
      openOptions("");
    }
  });
  entrySearch.addEventListener("input", () => openOptions(entrySearch.value));
  entrySearch.addEventListener("keydown", (event) => {
    const count = visibleOptions.length;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (entryOptions.hidden) {
          openOptions("");
        }
        if (count) {
          const step = event.key === "ArrowDown" ? 1 : -1;
          setActive(activeIndex < 0 ? (step > 0 ? 0 : count - 1) : (activeIndex + step + count) % count);
        }
        break;
      }
      case "Enter":
        if (!entryOptions.hidden && activeIndex >= 0) {
          event.preventDefault();
          chooseOption(activeIndex);
        }
        break;
      case "Escape":
        closeOptions();
        break;
    }
  });
  entrySearch.addEventListener("blur", closeOptions);
  // mousedown (not click) so the choice lands before the input loses focus and closes the list.
  entryOptions.addEventListener("mousedown", (event) => {
    event.preventDefault();
    const li = event.target.closest('[role="option"]');
    if (li) {
      chooseOption(Number(li.dataset.index));
    }
  });
})();
