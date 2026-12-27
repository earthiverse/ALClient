import { EventEmitter } from "node:events"
import { jest } from "@jest/globals"
import type { Socket } from "socket.io-client"
import { Observer } from "./Observer"
import { SocketDisconnectedError } from "./SocketRequest"
import type { GData } from "./definitions/adventureland-data"
import type { ClientToServerEvents, ServerData, ServerToClientEvents } from "./definitions/adventureland-server"

class FakeObserverSocket {
    public readonly emitter = new EventEmitter()
    public disconnected = false
    public emitted: Array<{ event: string; args: unknown[] }> = []
    public wasDisconnected = false
    public wereAllListenersRemoved = false

    public on(event: string, listener: (...args: unknown[]) => void): this {
        this.emitter.on(event, listener)
        return this
    }

    public off(event?: string, listener?: (...args: unknown[]) => void): this {
        if (event === undefined) {
            this.wereAllListenersRemoved = true
            this.emitter.removeAllListeners()
            return this
        }
        if (listener === undefined) {
            this.emitter.removeAllListeners(event)
            return this
        }
        this.emitter.off(event, listener)
        return this
    }

    public emit(event: string, ...args: unknown[]): this {
        this.emitted.push({ event, args })
        return this
    }

    public disconnect(): this {
        this.wasDisconnected = true
        if (!this.disconnected) {
            this.disconnected = true
            this.emitter.emit("disconnect", "io client disconnect")
        }
        return this
    }
}

function createObserver(serverName: string): {
    observer: Observer
    socket: FakeObserverSocket
} {
    const serverData: ServerData = {
        region: "ASIA",
        name: serverName as ServerData["name"],
        address: "test",
        path: "/test",
        players: 0,
        key: `ASIA${serverName}`,
    }
    const observer = new Observer(serverData, {} as GData)
    const socket = new FakeObserverSocket()
    observer.socket = socket as unknown as Socket<ServerToClientEvents, ClientToServerEvents>
    return { observer, socket }
}

beforeEach(() => {
    jest.useFakeTimers()
})

afterEach(() => {
    jest.useRealTimers()
})

describe("Observer", () => {
    test("sendPing resolves with elapsed latency", async () => {
        const { observer, socket } = createObserver("I")
        jest.setSystemTime(new Date("2026-01-15T12:00:00.000Z"))

        const pingPromise = observer.sendPing(false)

        // Advance time before the matching ping_ack arrives
        jest.advanceTimersByTime(35)
        socket.emitter.emit("ping_ack", { id: "other" })
        socket.emitter.emit("ping_ack", { id: "1" })

        // Verify emitted packet, resolved latency, recorded ping, and cleaned listener
        await expect(pingPromise).resolves.toBe(35)
        expect(socket.emitted).toEqual([{ event: "ping_trig", args: [{ id: "1" }] }])
        expect(observer.pings).toEqual([35])
        expect(socket.emitter.listenerCount("ping_ack")).toBe(0)
        expect(jest.getTimerCount()).toBe(0)
    })

    test("disconnect rejects pending request while connecting", async () => {
        const { observer, socket } = createObserver("II")
        // Simulate a socket still in the initial handshake where socket.disconnect() does not emit "disconnect"
        socket.disconnected = true

        const connectPromise = observer.waitForSocketEvents<void>({
            label: "connect",
            canRunWhileDisconnected: true,
            events: {
                welcome: (_data, { resolve }) => resolve(),
            },
        })

        observer.disconnect()

        await expect(connectPromise).rejects.toThrow(SocketDisconnectedError)
        await expect(connectPromise).rejects.toThrow("connect failed (disconnected: io client disconnect)")
        expect(socket.wasDisconnected).toBe(true)
        expect(socket.wereAllListenersRemoved).toBe(true)
        expect(jest.getTimerCount()).toBe(0)
    })

    test("disconnect rejects in-flight sendPing", async () => {
        const { observer, socket } = createObserver("III")

        const pingPromise = observer.sendPing(false)
        observer.disconnect()

        await expect(pingPromise).rejects.toThrow(SocketDisconnectedError)
        await expect(pingPromise).rejects.toThrow("ping failed (disconnected: io client disconnect)")
        expect(socket.emitter.listenerCount("ping_ack")).toBe(0)
        expect(jest.getTimerCount()).toBe(0)
    })
})
