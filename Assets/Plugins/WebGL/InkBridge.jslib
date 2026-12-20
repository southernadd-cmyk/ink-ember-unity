mergeInto(LibraryManager.library, {
  InkStateChanged: function (pointer) {
    var json = UTF8ToString(pointer);
    if (typeof window.inkGameState === 'function') window.inkGameState(json);
  }
});
