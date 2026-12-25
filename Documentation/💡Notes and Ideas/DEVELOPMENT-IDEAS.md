# Development ideas: MANAGER.Docktor

Directions that the code and history show. Roadmap items live only in the APK.audio root `roadmap.htm`.

- **Split by what is read.** `api/`, `readers/`, the script parts and the client files were cut apart (ROAD-3750, 3751).
- **Self-description over tables.** Containers describe their purpose and endpoints with labels; the hand rows were removed.
- **One holder of the socket.** Discovery Engine and the node ask DockTor over the bus, with a closed list of calls (BM-11).
- **The page is one screen of many.** Terminal, bus and browser say the same thing from one `@EVENT` line.
- **A read-only side door.** The labels listener lets bridge containers see endpoints without opening the main API (ROAD-3512).
- **Watch what nothing else watches.** The bus watchdog copies a browser to find failures that server checks cannot.
