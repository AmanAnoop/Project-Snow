# Snap board

`SnapBoard` renders named pieces in a tray and named one-piece slots. It offers a grid and a list with the same actions. Tap a piece and then a destination, use Tab and Enter or Space on those same controls, or drag by the grip. Escape cancels a selection. A room with three beds can supply three slots.

Mount the board only after checking the requesting chapter's settings with `boardsEnabled` on the server. Keep the existing list available when the switch is off. Supply a snapshot filtered for the viewer and omit `save` for anyone who cannot edit the equivalent list. Repeat the switch and current chapter permission checks on every write. Use a React key scoped to the chapter and board.

## Saving

Supply `save` from the client adapter for the page. A move contains the piece, its original slot, the requested slot, the board revision and a client key. Use the same key on a transport retry. At the persistence boundary, under one database lock or an equivalent atomic comparison and update:

1. Check access and the switch for the requested chapter. Check prior results for this board and client key before applying a retry.
2. Compare the expected revision to the current revision and return `conflict` with the current authorized snapshot if it differs.
3. Check that the piece and destination belong to the board, that the destination is open, and that the move follows the page's rules. `projectMove` mirrors the common placement checks for the optimistic display.
4. Apply only that move, advance the revision and return `saved` with the committed snapshot. For a rejected move return `failed` with a message the viewer can act on.

Refresh the snapshot with the page's existing refresh mechanism or with `subscribeToChanges` where the data publishes realtime changes. Change the revision for every write, including writes from the equivalent list. The board accepts newer snapshots, checks each undo and redo against the latest revision, and drops local history when a newer external revision arrives. A conflict shows the returned positions and asks the user to choose again.

If a response is lost after a write, refresh the snapshot or retry the same command at the transport layer to learn whether it committed. Keep the write controls and data authorization at the page boundary.
