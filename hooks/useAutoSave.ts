import { useCallback, useEffect, useRef, useState } from "react";

export const LARGE_NOTE_CHARS = 100_000;
const SMALL_SAVE_DELAY_MS = 2_000;
const LARGE_SAVE_DELAY_MS = 10_000;

function isAbortError(error: unknown) {
	return error instanceof Error && error.name === "AbortError";
}

export function useAutoSave(noteId: string, initialContent: string = "") {
	const [content, setContent] = useState(initialContent);
	const [lastSavedContent, setLastSavedContent] = useState(initialContent);
	const [isSaving, setIsSaving] = useState(false);
	const [saveCycle, setSaveCycle] = useState(0);

	const contentRef = useRef(content);
	const lastSavedRef = useRef(lastSavedContent);
	const abortRef = useRef<AbortController | null>(null);
	const generationRef = useRef(0);
	const noteIdRef = useRef(noteId);

	contentRef.current = content;
	lastSavedRef.current = lastSavedContent;
	noteIdRef.current = noteId;

	const isLargeNote = content.length > LARGE_NOTE_CHARS;

	const loadContent = useCallback((value: string) => {
		contentRef.current = value;
		lastSavedRef.current = value;
		setContent(value);
		setLastSavedContent(value);
	}, []);

	const saveNow = useCallback((mode: "auto" | "manual" = "manual") => {
		const snapshot = contentRef.current;
		const large = snapshot.length > LARGE_NOTE_CHARS;

		if (mode === "auto") {
			if (snapshot === lastSavedRef.current) return;
			if (large && abortRef.current) return;
		}

		if (mode === "manual") {
			const hadSaveInFlight = abortRef.current !== null;
			abortRef.current?.abort();
			if (snapshot === lastSavedRef.current && !hadSaveInFlight) return;
		}

		const generation = ++generationRef.current;
		const controller = new AbortController();
		abortRef.current = controller;
		setIsSaving(true);

		void (async () => {
			let failed = false;
			try {
				const response = await fetch("/api/notes", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						id: noteIdRef.current,
						content: snapshot,
					}),
					signal: controller.signal,
				});

				if (
					controller.signal.aborted ||
					generation !== generationRef.current
				) {
					return;
				}

				if (!response.ok) {
					throw new Error("Failed to save note");
				}

				lastSavedRef.current = snapshot;
				setLastSavedContent(snapshot);
			} catch (error) {
				if (
					generation !== generationRef.current ||
					isAbortError(error)
				) {
					return;
				}
				failed = true;
				console.error("Error saving note:", error);
			} finally {
				if (generation !== generationRef.current) return;
				if (abortRef.current === controller) abortRef.current = null;
				setIsSaving(false);
				if (failed && contentRef.current !== lastSavedRef.current) {
					setSaveCycle((cycle) => cycle + 1);
				}
			}
		})();
	}, []);

	useEffect(() => {
		if (content === lastSavedContent) return;

		const delay =
			content.length > LARGE_NOTE_CHARS
				? LARGE_SAVE_DELAY_MS
				: SMALL_SAVE_DELAY_MS;
		const timer = setTimeout(() => saveNow("auto"), delay);
		return () => clearTimeout(timer);
	}, [content, lastSavedContent, saveCycle, saveNow]);

	useEffect(() => {
		return () => {
			generationRef.current += 1;
			abortRef.current?.abort();
		};
	}, [noteId]);

	return {
		content,
		setContent,
		loadContent,
		isSaving,
		isLargeNote,
		saveNow,
	};
}
