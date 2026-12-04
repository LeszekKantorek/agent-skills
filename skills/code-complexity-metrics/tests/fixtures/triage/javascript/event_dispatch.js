// triage fixture: event-dispatch (large switch, each case one call; never a problem)
function dispatch(handler, event) {
  switch (event.type) {
    case 'opened':
      return handler.onOpened(event.arg);
    case 'closed':
      return handler.onClosed(event.arg);
    case 'keyDown':
      return handler.onKeyDown(event.arg);
    case 'keyUp':
      return handler.onKeyUp(event.arg);
    case 'click':
      return handler.onClick(event.arg);
    case 'doubleClick':
      return handler.onDoubleClick(event.arg);
    case 'scroll':
      return handler.onScroll(event.arg);
    case 'resize':
      return handler.onResize(event.arg);
    case 'focus':
      return handler.onFocus(event.arg);
    case 'blur':
      return handler.onBlur(event.arg);
    case 'hover':
      return handler.onHover(event.arg);
    case 'leave':
      return handler.onLeave(event.arg);
    case 'dragStart':
      return handler.onDragStart(event.arg);
    case 'dragEnd':
      return handler.onDragEnd(event.arg);
    case 'drop':
      return handler.onDrop(event.arg);
    case 'paste':
      return handler.onPaste(event.arg);
    case 'copy':
      return handler.onCopy(event.arg);
    case 'cut':
      return handler.onCut(event.arg);
    case 'undo':
      return handler.onUndo(event.arg);
    case 'redo':
      return handler.onRedo(event.arg);
    case 'save':
      return handler.onSave(event.arg);
    case 'load':
      return handler.onLoad(event.arg);
    case 'error':
      return handler.onError(event.arg);
    case 'tick':
      return handler.onTick(event.arg);
    case 'timeout':
      return handler.onTimeout(event.arg);
    case 'connect':
      return handler.onConnect(event.arg);
    case 'disconnect':
      return handler.onDisconnect(event.arg);
    case 'message':
      return handler.onMessage(event.arg);
    case 'ack':
      return handler.onAck(event.arg);
    case 'retry':
      return handler.onRetry(event.arg);
    case 'quit':
      return handler.onQuit(event.arg);
    default:
      return handler.onUnknown(event);
  }
}

module.exports = { dispatch };
