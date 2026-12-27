import { EventEmitter } from "node:events"
import { jest } from "@jest/globals"
import {
    PendingRequestTracker,
    SocketDisconnectedError,
    SocketTimeoutError,
    waitForSocketEvents,
} from "./SocketRequest"
import type { SocketLike } from "./SocketRequest"

type TestEvents = {
    data: (payload: { id: string; value: number }) => void
    error_event: (message: string) => void
}

class FakeSocket extends EventEmitter implements SocketLike<TestEvents> {
    public disconnected = false
}

beforeEach(() => {
    jest.useFakeTimers()
})

afterEach(() => {
    jest.useRealTimers()
})

describe("waitForSocketEvents", () => {
    test("resolves when matching event arrives", async () => {
        const socket = new FakeSocket()
        const tracker = new PendingRequestTracker()
        let wasEmitted = false

        const promise = waitForSocketEvents<number, TestEvents>(socket, {
            label: "loadData",
            timeoutMs: 1000,
            tracker,
            events: {
                data: (payload, { resolve }) => {
                    if (payload.id === "target") resolve(payload.value)
                },
                error_event: (message, { reject }) => {
                    reject(new Error(message))
                },
            },
            emit: () => {
                wasEmitted = true
            },
        })

        // Non-matching event should leave the request pending
        socket.emit("data", { id: "other", value: 1 })
        expect(wasEmitted).toBe(true)
        expect(tracker.size).toBe(1)

        socket.emit("data", { id: "target", value: 42 })

        // Check resolved value and complete cleanup of timers, listeners, and tracker
        await expect(promise).resolves.toBe(42)
        expect(socket.listenerCount("data")).toBe(0)
        expect(socket.listenerCount("error_event")).toBe(0)
        expect(tracker.size).toBe(0)
        expect(jest.getTimerCount()).toBe(0)
    })

    test("rejects when failure event arrives", async () => {
        const socket = new FakeSocket()
        const tracker = new PendingRequestTracker()

        const promise = waitForSocketEvents<number, TestEvents>(socket, {
            label: "loadData",
            timeoutMs: 1000,
            tracker,
            events: {
                data: (payload, { resolve }) => resolve(payload.value),
                error_event: (message, { reject }) => reject(new Error(message)),
            },
        })

        socket.emit("error_event", "not allowed")

        await expect(promise).rejects.toThrow("not allowed")
        expect(socket.listenerCount("data")).toBe(0)
        expect(socket.listenerCount("error_event")).toBe(0)
        expect(tracker.size).toBe(0)
        expect(jest.getTimerCount()).toBe(0)
    })

    test("rejects with SocketTimeoutError on expiry", async () => {
        const socket = new FakeSocket()
        const tracker = new PendingRequestTracker()

        const promise = waitForSocketEvents<number, TestEvents>(socket, {
            label: "loadData",
            timeoutMs: 500,
            tracker,
            events: {
                data: (payload, { resolve }) => resolve(payload.value),
            },
        })

        jest.advanceTimersByTime(500)

        await expect(promise).rejects.toThrow(SocketTimeoutError)
        await expect(promise).rejects.toThrow("loadData timed out (500ms)")
        expect(socket.listenerCount("data")).toBe(0)
        expect(tracker.size).toBe(0)
    })

    test("ignores later events after settling", async () => {
        const socket = new FakeSocket()

        const promise = waitForSocketEvents<number, TestEvents>(socket, {
            label: "loadData",
            timeoutMs: 1000,
            events: {
                data: (payload, { resolve, reject }) => {
                    resolve(payload.value)
                    reject(new Error("should be ignored"))
                },
            },
        })

        socket.emit("data", { id: "a", value: 7 })
        socket.emit("data", { id: "b", value: 99 })
        jest.advanceTimersByTime(1000)

        await expect(promise).resolves.toBe(7)
    })

    test("rejects immediately when socket is disconnected", async () => {
        const socket = new FakeSocket()
        socket.disconnected = true
        const tracker = new PendingRequestTracker()
        let wasEmitted = false

        const promise = waitForSocketEvents<number, TestEvents>(socket, {
            label: "loadData",
            tracker,
            events: {
                data: (payload, { resolve }) => resolve(payload.value),
            },
            emit: () => {
                wasEmitted = true
            },
        })

        await expect(promise).rejects.toThrow(SocketDisconnectedError)
        await expect(promise).rejects.toThrow("loadData failed (disconnected)")
        expect(wasEmitted).toBe(false)
        expect(socket.listenerCount("data")).toBe(0)
        expect(tracker.size).toBe(0)
        expect(jest.getTimerCount()).toBe(0)
    })

    test("allows starting while disconnected when opted in", async () => {
        const socket = new FakeSocket()
        socket.disconnected = true

        const promise = waitForSocketEvents<number, TestEvents>(socket, {
            label: "connect",
            canRunWhileDisconnected: true,
            events: {
                data: (payload, { resolve }) => resolve(payload.value),
            },
            emit: () => {
                // Simulate a synchronous response emitted right when opening the socket
                socket.emit("data", { id: "connect", value: 1 })
            },
        })

        await expect(promise).resolves.toBe(1)
        expect(socket.listenerCount("data")).toBe(0)
        expect(jest.getTimerCount()).toBe(0)
    })

    test("rejects pending request when tracker disconnects", async () => {
        const socket = new FakeSocket()
        const tracker = new PendingRequestTracker()

        const promise = waitForSocketEvents<number, TestEvents>(socket, {
            label: "loadData",
            timeoutMs: 1000,
            tracker,
            events: {
                data: (payload, { resolve }) => resolve(payload.value),
            },
        })

        tracker.rejectAll("ping timeout")

        await expect(promise).rejects.toThrow(SocketDisconnectedError)
        await expect(promise).rejects.toThrow("loadData failed (disconnected: ping timeout)")
        expect(socket.listenerCount("data")).toBe(0)
        expect(tracker.size).toBe(0)
        expect(jest.getTimerCount()).toBe(0)
    })

    test("cleans up when emit throws synchronously", async () => {
        const socket = new FakeSocket()
        const tracker = new PendingRequestTracker()

        const promise = waitForSocketEvents<number, TestEvents>(socket, {
            label: "loadData",
            timeoutMs: 1000,
            tracker,
            events: {
                data: (payload, { resolve }) => resolve(payload.value),
            },
            emit: () => {
                throw new Error("emit failed")
            },
        })

        await expect(promise).rejects.toThrow("emit failed")
        expect(socket.listenerCount("data")).toBe(0)
        expect(tracker.size).toBe(0)
        expect(jest.getTimerCount()).toBe(0)
    })

    test("cleans up when event handler throws synchronously", async () => {
        const socket = new FakeSocket()
        const tracker = new PendingRequestTracker()

        const promise = waitForSocketEvents<number, TestEvents>(socket, {
            label: "loadData",
            timeoutMs: 1000,
            tracker,
            events: {
                data: () => {
                    throw new Error("handler boom")
                },
            },
        })

        socket.emit("data", { id: "a", value: 1 })

        await expect(promise).rejects.toThrow("handler boom")
        expect(socket.listenerCount("data")).toBe(0)
        expect(tracker.size).toBe(0)
        expect(jest.getTimerCount()).toBe(0)
    })
})
