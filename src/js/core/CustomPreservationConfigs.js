/* global PydioCore */
// Without the scheduler "preserve" hook, requests post to the event watcher. On those hosts the
// toolbar Preserve button is a vanitizer button (deployed by ansible) that calls
// Curate.preservation.submit; vanitizer buttons cannot go in the right-click menu, so that entry is registered here.
var preserveHookPresent = true;

function registryHasPreserveHook(registry) {
  return !!(registry && registry.querySelector('action[name="preserve"]'));
}

function syncPreserveHook(registry) {
  if (!pydio.user) {
    return;
  }
  preserveHookPresent = registryHasPreserveHook(registry);
  if (preserveHookPresent) {
    return;
  }
  // Re-registered on every registry load, which rebuilds the GUI actions.
  const action = new PydioCore.Action(
    {
      name: "preserve",
      icon_class: "mdi mdi-console",
      text: "Preserve",
      title: "Preserve",
      callback: () => submitPreservationRequest("1"),
    },
    { selection: true, dir: false, actionBar: false, contextMenu: true },
    { dir: true, file: true, unique: false, multipleOnly: false },
    { read: true, userLogged: true, write: true },
  );
  pydio.getController().updateGuiActions(new Map([["preserve", action]]));
}

function showPreserveError(status, denied) {
  let message = `Preservation request failed (HTTP ${status})`;
  if (status === 401) {
    message = "Preservation request rejected: sign in again and retry";
  } else if (status === 403) {
    message = `You do not have permission to preserve: ${denied}`;
  }
  pydio.displayMessage("ERROR", message);
}

function showPreserveNetworkError(error) {
  console.error("Fetch error:", error);
  pydio.displayMessage("ERROR", "Preservation request failed: network error");
}

async function submitViaWatcher(configId, paths, token) {
  let status;
  let deniedPath;
  try {
    const response = await fetch(`${window.location.origin}/curate/preserve`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ paths, configId: configId.toString() }),
    });
    status = response.status;
    if (status === 403 && typeof response.json === "function") {
      deniedPath = await response.json().then(
        (b) => b.path,
        () => undefined,
      );
    }
  } catch (error) {
    showPreserveNetworkError(error);
    return;
  }
  if (status === 202) {
    pydio.displayMessage("SUCCESS", `Preservation started for ${paths.length} item(s)`);
  } else {
    showPreserveError(status, deniedPath || paths.join(", "));
  }
}

function watchPreserveHook() {
  syncPreserveHook(pydio.getXmlRegistry());
  pydio.observe("registry_loaded", syncPreserveHook);
}

async function submitPreservationRequest(configId) {
  // Read first: the selection can change while the token is fetched.
  const paths = pydio._dataModel._selectedNodes.map(
    (n) => Curate.workspaces.getOpenWorkspace() + n._path,
  );
  let token;
  try {
    token = await PydioApi._PydioRestClient.getOrUpdateJwt();
  } catch (error) {
    console.error("Could not get a session token:", error);
    showPreserveError(401);
    return;
  }
  const url = `${window.location.origin}/a/scheduler/hooks/preserve`;
  if (!preserveHookPresent) {
    return submitViaWatcher(configId, paths, token);
  }
  const bodyData = JSON.stringify({
    Paths: paths,
    JobParameters: { ConfigId: configId.toString() },
  });
  const headers = {
    accept: "application/json",
    "accept-language": "en-GB,en-US;q=0.9,en;q=0.8",
    authorization: `Bearer ${token}`,
    "cache-control": "no-cache",
    "content-type": "application/json",
    pragma: "no-cache",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "x-pydio-language": "en-us",
  };
  try {
    const response = await fetch(url, {
      method: "POST",
      mode: "cors",
      headers: headers,
      body: bodyData,
    });
    if (response.ok) {
      console.info("Preservation config initiated successfully");
    } else {
      showPreserveError(response.status, paths.join(", "));
    }
  } catch (error) {
    showPreserveNetworkError(error);
  }
}
// Retrieves saved preservation configs from the server at route GET /api/v1/preservation-configs
// Stores the configs in sessionStorage under the key "preservationConfigs"
async function getPreservationConfigs() {
  const endpoint = "/api/v1/preservation-configs";
  if (window.curateDebug) {
    console.log(`Preservation endpoint: ${endpoint}`);
  }
  const url = `${window.location.origin}${endpoint}`;
  const token = await PydioApi._PydioRestClient.getOrUpdateJwt();
  return fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    method: "GET",
  })
    .then((response) => {
      if (!response.ok) {
        throw new Error(`HTTP error! Status: ${response.status}`);
      }
      return response.json();
    })
    .then((data) => {
      //save configs to session
      sessionStorage.setItem("preservationConfigs", JSON.stringify(data));
    })
    .catch((error) => {
      console.error("Fetch error:", error);
    });
}

function createDivBesideElement(targetElement, content, childItems) {
  const div = document.createElement("div");
  div.id = "preservationConfigsSubMenu";
  div.innerHTML = content;
  childItems.forEach((item) => {
    let c = document.createElement("div");
    const bookmark = JSON.parse(localStorage.getItem(item.id) || "{}");
    c.style.transition = "0.3s ease all";
    c.addEventListener("mouseenter", (e) => {
      e.target.style.background = "var(--md-sys-color-outline-variant-50)";
    });
    c.addEventListener("mouseleave", (e) => {
      e.target.style.background = "none";
    });
    c.addEventListener("click", (e) => {
      if (e.target.classList.contains("mdi-star-outline")) {
        console.info("bookmarked!");
        localStorage.setItem(item.id, JSON.stringify({ name: item.name, bookmarked: true }));
        e.target.classList.remove("mdi-star-outline");
        e.target.classList.add("mdi-star");
        div.remove();
      } else if (e.target.classList.contains("mdi-star")) {
        console.info("un-bookmarked!");
        localStorage.setItem(item.id, JSON.stringify({ name: item.name, bookmarked: false }));
        e.target.classList.remove("mdi-star");
        e.target.classList.add("mdi-star-outline");
        div.remove();
      } else {
        //executing config
        submitPreservationRequest(item.id);
        div.remove();
      }
    }); //add run config handler

    c.innerHTML =
      '<span role="menuitem" tabindex="0" style="border: 10px; box-sizing: border-box; display: block; font-family: Roboto, sans-serif; -webkit-tap-highlight-color: rgba(0, 0, 0, 0); cursor: pointer; text-decoration: none; margin: 0px; padding: 0px; outline: none; font-size: 15px; font-weight: inherit; position: relative; color: var(--md-sys-color-inverse-surface); line-height: 32px; transition: all 450ms cubic-bezier(0.23, 1, 0.32, 1) 0ms; min-height: 32px; white-space: nowrap; background: none;width:inherit;"><div style="width:inherit;"><div style="width:inherit;margin-left: 24px; position: relative; display:flex;align-content: center;flex-wrap: nowrap;flex-direction: row;align-items: center;justify-content: flex-start;"><div role="menuLabel" style="max-width:8em;overflow-x:clip;text-overflow:ellipsis;">Source Editor</div><span class="mdi mdi-star-outline menu-icons" color="#757575" style="color: rgb(117, 117, 117);font-size: 16px; display: block; user-select: none; transition: all 450ms cubic-bezier(0.23, 1, 0.32, 1) 0ms; height: 24px; width: 24px;padding: 5px; padding-left:10px; position:absolute; right:24px"></span></div></div></span>';
    c.querySelector('[role="menuLabel"]').innerText = item.name;
    div.querySelector('[role="menu"]').appendChild(c);
    if (bookmark && bookmark.bookmarked) {
      let ic = c.querySelector(".mdi-star-outline");
      ic.classList.remove("mdi-star-outline");
      ic.classList.add("mdi-star");
    }
  });
  const noConfigs = document.createElement("div");
  noConfigs.innerHTML =
    '<span role="menuitem" tabindex="0" style="border: 10px; box-sizing: border-box; display: block; font-family: Roboto, sans-serif; -webkit-tap-highlight-color: rgba(0, 0, 0, 0); cursor: pointer; text-decoration: none; margin: 0px; padding: 0px; outline: none; font-size: 15px; font-weight: inherit; position: relative; color: var(--md-sys-color-inverse-surface); line-height: 32px; transition: all 450ms cubic-bezier(0.23, 1, 0.32, 1) 0ms; min-height: 32px; white-space: nowrap; background: none;width:inherit;"><div style="width:inherit;"><div style="width:inherit;margin-left: 24px; position: relative; display:flex;align-content: center;flex-wrap: nowrap;flex-direction: row;align-items: center;justify-content: flex-start;"><div role="menuLabel" style="max-width:8em;overflow-x:clip;text-overflow:ellipsis;">Source Editor</div></div></div></span>';
  noConfigs.querySelector('[role="menuLabel"]').innerText = "Create New";
  noConfigs.style.transition = "0.3s ease all";
  noConfigs.addEventListener("mouseenter", (e) => {
    e.target.style.background = "var(--md-sys-color-outline-variant-50)";
  });
  noConfigs.addEventListener("mouseleave", (e) => {
    e.target.style.background = "none";
  });
  noConfigs.addEventListener("click", () => {
    document.querySelector("#preservationConfigsSubMenu").remove();

    new Curate.ui.modals.curatePopup(
      { title: "Preservation Configs" },
      {
        afterLoaded: (popup) => {
          const configsInterface = document.createElement("preservation-go-config-manager");
          popup.querySelector(".config-main-options-container").appendChild(configsInterface);
        },
      },
    ).fire();
  });
  div.querySelector('[role="menu"]').appendChild(noConfigs);
  document.body.appendChild(div);
  const item = targetElement.getBoundingClientRect();
  const menu = (targetElement.closest('[role="menu"]') || targetElement).getBoundingClientRect();
  placeInViewport(div, div.firstChild, { top: item.top, left: menu.left, right: menu.right });
  return div;
}

// Opens beside the anchor (right if it fits, else left) and grows to the viewport, scrolling only beyond it.
function placeInViewport(div, card, anchor, margin = 8) {
  div.style.position = "fixed";
  div.style.zIndex = "2100";
  card.style.position = "relative";
  card.style.maxHeight = `${window.innerHeight - 2 * margin}px`;
  card.style.overflowY = "auto";
  const { width, height } = card.getBoundingClientRect();
  const left =
    anchor.right + width + margin <= window.innerWidth ? anchor.right : anchor.left - width;
  const top = Math.min(anchor.top, window.innerHeight - height - margin);
  div.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - width - margin))}px`;
  div.style.top = `${Math.max(margin, top)}px`;
}
function createMenuItem(label, iconClass, fontSize = "16px", padding = "5px") {
  const clone = document.createElement("div");
  clone.style.transition = "0.3s ease all";
  clone.style.maxWidth = "20em";
  clone.addEventListener("mouseenter", (e) => {
    e.target.style.background = "var(--md-sys-color-outline-variant-50)";
  });
  clone.addEventListener("mouseleave", (e) => {
    e.target.style.background = "none";
  });
  clone.id = "preservationConfigDropdown";
  clone.innerHTML =
    '<span role="menuitem" tabindex="0" style="border: 10px; box-sizing: border-box; display: block; font-family: Roboto, sans-serif; -webkit-tap-highlight-color: rgba(0, 0, 0, 0); cursor: pointer; text-decoration: none; margin: 0px; padding: 0px; outline: none; font-size: 15px; font-weight: inherit; position: relative; color: var(--md-sys-color-inverse-surface); line-height: 32px; transition: all 450ms cubic-bezier(0.23, 1, 0.32, 1) 0ms; min-height: 32px; white-space: nowrap; background: none;"><div><div style="margin-left: 0px; padding: 0px 64px 0px 24px; position: relative;"><span class="mdi ' +
    iconClass +
    ' menu-icons" color="#757575" style="color: rgb(117, 117, 117); position: absolute; font-size:' +
    fontSize +
    ";display: block; user-select: none; transition: all 450ms cubic-bezier(0.23, 1, 0.32, 1) 0ms; height: 24px; width: 24px; top: 4px; margin: 0px; right: 24px; fill: rgb(117, 117, 117); padding: " +
    padding +
    ';"></span><div role="menuLabel" style="overflow-x:clip;text-overflow:ellipsis;">' +
    label +
    "</div></div></div></span>";
  return clone;
}
function addPreservationWorkflows(menu) {
  const savedConfigs = JSON.parse(sessionStorage.getItem("preservationConfigs"));
  const standardPreserveKeyw = "Preserve";
  setTimeout(() => {
    for (const a of menu.querySelectorAll("div")) {
      if (a.innerText == standardPreserveKeyw) {
        const clone = createMenuItem("Preservation Configs", "mdi-menu-right", "24px", "0px");
        menu.insertBefore(clone, a.nextSibling); // Insert the clone underneath the found element
        const placedDiv = document.querySelector("#preservationConfigDropdown");
        const clickCodes = [1, 3];

        document.addEventListener("mousedown", () => {}, { once: true });
        // Hover opens the submenu; leaving both the item and the submenu closes it after a short grace.
        let closeTimer;
        const scheduleClose = () => {
          clearTimeout(closeTimer);
          closeTimer = setTimeout(
            () => document.querySelector("#preservationConfigsSubMenu")?.remove(),
            300,
          );
        };
        const openSubMenu = () => {
          clearTimeout(closeTimer);
          if (document.querySelector("#preservationConfigsSubMenu")) {
            return;
          }
          const content =
            '<div style="color: var(--md-sys-color-inverse-surface); background-color: transparent; transition: transform 250ms cubic-bezier(0.23, 1, 0.32, 1) 0ms, opacity 250ms cubic-bezier(0.23, 1, 0.32, 1) 0ms; box-sizing: border-box; font-family: Roboto, sans-serif; -webkit-tap-highlight-color: rgba(0, 0, 0, 0); box-shadow: rgba(0, 0, 0, 0.12) 0px 1px 6px, rgba(0, 0, 0, 0.12) 0px 1px 4px; border-radius: 20px; position: fixed; z-index: 2100; opacity: 1; transform: scale(1, 1); transform-origin: left top; max-height: 963px; overflow-y: auto;"><div style="max-height: 100%; overflow-y: auto; transform: scaleX(1); opacity: 1; transform-origin: left top; transition: transform 250ms cubic-bezier(0.23, 1, 0.32, 1) 0ms, opacity 250ms cubic-bezier(0.23, 1, 0.32, 1) 0ms;"><div style="opacity: 1; transform: scaleY(1); transform-origin: left top; transition: transform 500ms cubic-bezier(0.23, 1, 0.32, 1) 0ms, opacity 500ms cubic-bezier(0.23, 1, 0.32, 1) 0ms;"><div role="presentation" style="z-index: 1000; position: relative; width: 192px;"><div role="menu" style="padding: 16px 0px; display: table-cell; user-select: none; width: 192px;"></div></div></div></div></div>';
          const subMenuDiv = createDivBesideElement(placedDiv, content, savedConfigs); //create submenu
          subMenuDiv.addEventListener("mouseenter", () => clearTimeout(closeTimer));
          subMenuDiv.addEventListener("mouseleave", scheduleClose);
          setTimeout(() => {
            document.addEventListener(
              "mousedown",
              (e) => {
                if (clickCodes.includes(e.which)) {
                  if (!subMenuDiv.contains(e.target)) {
                    subMenuDiv.remove();
                  }
                }
              },
              { once: true },
            );
          }, 100);
        };
        placedDiv.addEventListener("click", openSubMenu);
        placedDiv.addEventListener("mouseenter", openSubMenu);
        placedDiv.addEventListener("mouseleave", scheduleClose);
        savedConfigs.forEach((config) => {
          const bookmark = JSON.parse(localStorage.getItem(config.id.toString()) || "{}");
          if (bookmark && bookmark.bookmarked) {
            const markedConfigDiv = createMenuItem(config.name, "mdi-console");
            markedConfigDiv.addEventListener("click", () => {
              submitPreservationRequest(config.id);
              document.body.click(); // Cells closes its menu on a click outside it
            });

            menu.insertBefore(markedConfigDiv, a.nextSibling);
          }
        });
        return;
      } else if (document.querySelector("#preservationConfigDropdown")) {
        document.querySelector("#preservationConfigDropdown").remove();
      }
    }
  }, 10);
}
// Callback function to handle mutations
function handleMutations(e) {
  if (
    document.querySelector("#\\/recycle_bin") &&
    document.querySelector("#\\/recycle_bin").contains(e.target)
  ) {
    if (document.querySelector("#preservationConfigDropdown")) {
      document.querySelector("#preservationConfigDropdown").remove();
    }
    return;
  }
  const contextObserver = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const menuElement = node.querySelector('.context-menu [role="menu"]');
          if (menuElement) {
            addPreservationWorkflows(menuElement);
            contextObserver.disconnect(); // Disconnect this specific observer instance
          }
        }
      });
    });
  });
  contextObserver.observe(document.body, {
    childList: true,
    subtree: true,
    once: true,
  });
}

if (window.Curate && typeof window.Curate === "object") {
  window.Curate.preservation = { submit: submitPreservationRequest };
}

window.addEventListener("load", () => {
  (async function () {
    const waitForGlobalVariable = (varName, interval = 50) => {
      return new Promise((resolve) => {
        const checkInterval = setInterval(() => {
          if (window[varName] !== undefined) {
            clearInterval(checkInterval);
            resolve(window[varName]);
          }
        }, interval);
      });
    };

    try {
      await waitForGlobalVariable("PydioApi");
      getPreservationConfigs();
      await waitForGlobalVariable("pydio");
      await waitForGlobalVariable("PydioCore");
      watchPreserveHook();
    } catch (error) {
      console.error("An error occurred:", error);
    }
  })();

  setTimeout(() => {
    document.addEventListener(
      "mousedown",
      (e) => {
        if (
          document.querySelector('.context-menu [role="menu"]') &&
          document.querySelector('.context-menu [role="menu"]').contains(e.target)
        ) {
          return;
        }
        if (!document.querySelector(".main-files-list")) {
          return;
        }
        if (e.which == 3 && document.querySelector(".main-files-list").contains(e.target)) {
          if (
            document.querySelector('.context-menu [role="menu"]') &&
            !document.querySelector("#preservationConfigDropdown")
          ) {
            setTimeout(() => {
              addPreservationWorkflows(document.querySelector('.context-menu [role="menu"]'));
            }, 100);
          } else {
            handleMutations(e);
          }
        } else if (document.querySelector("#preservationConfigDropdown")) {
          setTimeout(() => {
            if (document.querySelector("#preservationConfigDropdown")) {
              document.querySelector("#preservationConfigDropdown").remove();
            }
          }, 150);
        }
      },
      150,
    );
  });
});
