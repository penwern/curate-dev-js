import { currentUserCanViewDashboard } from "../web-components/dashboard/client.js";

const UPLOAD_WORKSPACES = ["quarantine", "personal-files", "common-files"];

// Cells makes a new user object, without roles, on every workspace change. The last answer is kept
// so that a drop right after a change is judged on it.
let superUserId = null;

function readRoles() {
  const user = pydio.user;
  if (!user || pydio.Parameters.has("MINISITE")) return;
  user.getIdmUser().then(
    () => {
      if (pydio.user === user) {
        superUserId = currentUserCanViewDashboard() ? user.id : null;
      }
    },
    (error) => console.warn("Could not read the user's roles", error),
  );
}

window.addEventListener("load", function watchRoles() {
  if (!window.pydio) {
    setTimeout(watchRoles, 50);
    return;
  }
  readRoles();
  pydio.observe("registry_loaded", readRoles);
});

/**
 * Standard users upload to Quarantine, Personal Files and Common Files only. Shows them where to
 * go when the open workspace is another one. Upload links (MINISITE) have their own permissions.
 * @returns {boolean} true when the drop must not go ahead
 */
export function refuseDropHere() {
  const user = pydio.user;
  if (
    !user ||
    pydio.Parameters.has("MINISITE") ||
    UPLOAD_WORKSPACES.includes(user.getActiveRepositoryObject()?.getSlug()) ||
    currentUserCanViewDashboard() ||
    user.id === superUserId
  ) {
    return false;
  }
  if (!user.idmUser) readRoles();
  Curate.ui.modals
    .curatePopup({
      title: "You do not have permission to upload to this workspace",
      type: "warning",
      content: `<div>
                  <p>Please upload your content to the Quarantine workspace instead. This will ensure your content is correctly scanned for malware before being released into the system.</p>
                  <p>You can also upload your content to the Personal and Common Files workspaces, which is scanned for malware once but will not be quarantined and cannot be released into the system.</p>
                </div>`,
    })
    .fire();
  return true;
}

const permissionHandlers = {
  sharedSite: {
    enforceNoCustomActions: {
      event: "readystatechange",
      target: document,
      description: "enforce no custom actions for shared sites",
      handler: () => {
        // console.log("shared site enforce no custom actions")
        if (window.location.pathname.includes("/public/")) {
          const moreButton = document.querySelector(
            ".toolbars-button-menu.action-group_more_action",
          );
          const darkModeButton = Array.from(document.querySelector("#main-toolbar").children).find(
            (n) => n.type === "button" && n.querySelector(".action-local_toggle_theme"),
          );
          const newButton = Array.from(document.querySelectorAll(".toolbars-button-menu")).find(
            (n) => n.classList.length == 1,
          );
          moreButton ? moreButton.remove() : null;
          darkModeButton ? darkModeButton.remove() : null;
          newButton ? newButton.remove() : null;
        }
      },
    },
  },
  move: {},
};

//main, onload attach all permission enforcing event handlers described above.
document.addEventListener("DOMContentLoaded", () => {
  attachAllEventHandlers(permissionHandlers);
});

//functions
function attachAllEventHandlers(permissionEvents) {
  Object.entries(permissionEvents).forEach(([category, events]) => {
    Object.entries(events).forEach(([eventName, { event, target, handler }]) => {
      // console.log("attaching event handler", permissionEvents[category][eventName])
      try {
        target.addEventListener(event, handler);
      } catch (_err) {
        console.error("could not attach: ", permissionEvents[category][eventName]);
      }
    });
  });
}
