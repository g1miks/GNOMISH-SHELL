// Which app of the list a running program belongs to. A shortcut often names another file than the one that runs then:
// programs that update themselves keep each version in a folder of its own, Steam's windows are its helper's, and a
// link to a game names no file at all. For the pages (window.Owner) and the main process.
(function (root) {
  // The file the shortcut would name (lower case, as all paths here).
  const asNamed = (exe) => exe
    .replace(/\\bin\\cef\\[^\\]+\\steamwebhelper\.exe$/, '\\steam.exe')
    .replace(/\\riotclientelectron\\[^\\]+\.exe$/, '\\riotclientservices.exe');
  // …\Discord\app-1.0.9275\Discord.exe -> …\Discord; the starter in there can have another name (FACEIT-launcher.exe).
  const versionsIn = (exe) => (/^(.+)\\app-\d[\w.-]*\\[^\\]+$/.exec(exe) || [])[1];
  const folderOf = (exe) => exe.slice(0, exe.lastIndexOf('\\'));

  // -> (path, lower case) => whether it is this app's; null: nothing is known of its files
  function matcher(app) {
    if (app.folder) { // a game: whatever runs from there
      const dir = app.folder.toLowerCase().replace(/\\*$/, '\\');
      return (x) => x.startsWith(dir);
    }
    if (app.exe) {
      const e = app.exe.toLowerCase(), home = folderOf(e);
      return (x) => x === e || asNamed(x) === e || versionsIn(x) === home;
    }
    if (app.aumid) { // …\WindowsApps\<Name>_<version>_<arch>__<publisher>\…
      const fam = app.aumid.split('!')[0].toLowerCase(), i = fam.lastIndexOf('_');
      const name = '\\windowsapps\\' + fam.slice(0, i) + '_', pub = '__' + fam.slice(i + 1) + '\\';
      if (i > 0) return (x) => x.includes(name) && x.includes(pub);
    }
    return null;
  }

  // The one whose shortcut names that very file, or else the first that it could be.
  function find(list, exe) {
    const x = exe.toLowerCase();
    return list.find((a) => a.exe && !a.folder && a.exe.toLowerCase() === x) || list.find((a) => { const fn = matcher(a); return !!fn && fn(x); }) || null;
  }

  const Owner = { matcher, find };
  if (typeof module === 'object' && module.exports) module.exports = Owner; else root.Owner = Owner;
})(typeof window === 'undefined' ? globalThis : window);
