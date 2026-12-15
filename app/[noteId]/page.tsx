"use client";
import dynamic from "next/dynamic";
import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { ICommand } from "@uiw/react-md-editor";
import CopyableText from "../../components/CopyableText";
import { useAutoSave } from "../../hooks/useAutoSave";
import rehypeSanitize from "rehype-sanitize";
import styles from "../styles.module.css";

const MDEditor = dynamic(
	() => import("@uiw/react-md-editor").then((mod) => mod.default),
	{ ssr: false }
);

interface PageProps {
	params: Promise<{ noteId: string }>;
}

declare global {
	interface Window {
		grecaptcha: {
			ready: (callback: () => void) => void;
			execute: (
				siteKey: string,
				options: { action: string }
			) => Promise<string>;
		};
	}
}

type PreviewMode = "edit" | "live";

const plainCommands: ICommand[] = [];

function ActionButton({
	label,
	title,
	pressed,
	disabled = false,
	onClick,
	children,
}: {
	label: string;
	title: string;
	pressed?: boolean;
	disabled?: boolean;
	onClick: () => void;
	children?: React.ReactNode;
}) {
	return (
		<button
			type="button"
			className="editor-action"
			aria-label={label}
			title={title}
			aria-pressed={pressed}
			aria-disabled={disabled}
			disabled={disabled}
			data-active={pressed ? "true" : "false"}
			onClick={(event) => {
				event.stopPropagation();
				if (disabled) return;
				onClick();
			}}
		>
			{children}
			{label}
		</button>
	);
}

function fallbackCopy(text: string) {
	const el = document.createElement("textarea");
	el.value = text;
	el.setAttribute("readonly", "");
	el.style.position = "fixed";
	el.style.top = "0";
	el.style.left = "0";
	el.style.opacity = "0";
	document.body.appendChild(el);
	el.focus();
	el.select();
	el.setSelectionRange(0, el.value.length);
	const copied = document.execCommand("copy");
	document.body.removeChild(el);
	return copied;
}

async function getInitialContent(noteId: string, recaptchaToken: string) {
	try {
		const response = await fetch(
			`/api/notes?id=${noteId}&recaptchaToken=${recaptchaToken}`
		);
		if (!response.ok) {
			throw new Error("Failed to fetch note");
		}
		const data = await response.json();
		return data.content;
	} catch (error) {
		console.error("Error fetching note:", error);
		return "";
	}
}

export default function NotePage({ params }: PageProps) {
	const { noteId } = React.use(params);
	const { content, setContent, loadContent, isSaving, isLargeNote, saveNow } =
		useAutoSave(noteId);
	const [showSaving, setShowSaving] = useState(false);
	const [copyNotice, setCopyNotice] = useState<string | null>(null);
	const [previewMode, setPreviewMode] = useState<PreviewMode>("edit");
	const [isLoading, setIsLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const contentRef = useRef(content);
	const previewModeRef = useRef(previewMode);
	const saveNowRef = useRef(saveNow);
	const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	contentRef.current = content;
	previewModeRef.current = previewMode;
	saveNowRef.current = saveNow;

	useEffect(() => {
		if (isSaving) {
			setShowSaving(true);
		} else {
			const timer = setTimeout(() => {
				setShowSaving(false);
			}, 500);
			return () => clearTimeout(timer);
		}
	}, [isSaving]);

	useEffect(() => {
		return () => {
			if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
		};
	}, []);

	useEffect(() => {
		if (isLargeNote && previewMode !== "edit") {
			setPreviewMode("edit");
		}
	}, [isLargeNote, previewMode]);

	const extraCommands = useMemo<ICommand[]>(() => {
		const notifyCopy = (message: string) => {
			setCopyNotice(message);
			if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
			copiedTimerRef.current = setTimeout(() => setCopyNotice(null), 1600);
		};

		const copyPage = () => {
			const text = contentRef.current;
			const succeed = () => notifyCopy("Copied");
			const fail = () => notifyCopy("Couldn't copy");

			const copyWithFallback = () => {
				if (fallbackCopy(text)) succeed();
				else fail();
			};

			if (!navigator.clipboard?.writeText) {
				copyWithFallback();
				return;
			}

			navigator.clipboard.writeText(text).then(succeed).catch(copyWithFallback);
		};

		const modeButton = (
			mode: PreviewMode,
			label: string,
			title: string
		): ICommand => ({
			name: mode,
			keyCommand: `mode-${mode}`,
			render: () => (
				<ActionButton
					label={label}
					title={title}
					pressed={previewModeRef.current === mode}
					onClick={() => setPreviewMode(mode)}
				/>
			),
		});

		const commands: ICommand[] = [];

		if (!isLargeNote) {
			commands.push(
				modeButton("edit", "Write", "Edit the note"),
				modeButton("live", "Split", "Edit with the rendered note beside it"),
				{ name: "divider", keyCommand: "divider" }
			);
		}

		commands.push({
			name: "copy",
			keyCommand: "copy-page",
			render: () => (
				<ActionButton
					label="Copy"
					title="Copy entire page"
					onClick={copyPage}
				>
					<svg
						width="14"
						height="14"
						viewBox="0 0 24 24"
						aria-hidden="true"
					>
						<path
							fill="currentColor"
							d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"
						/>
					</svg>
				</ActionButton>
			),
		});

		if (isLargeNote) {
			commands.push({
				name: "save",
				keyCommand: "save-page",
				render: () => (
					<ActionButton
						label="Save"
						title="Save now. Replaces any save still in progress."
						onClick={() => saveNowRef.current("manual")}
					/>
				),
			});
		}

		return commands;
	}, [isLargeNote]);

	useEffect(() => {
		// Load reCAPTCHA script
		const script = document.createElement("script");
		script.src = `https://www.google.com/recaptcha/api.js?render=${process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY}`;
		script.async = true;
		script.defer = true;

		script.onload = () => {
			// Initialize content loading after script is loaded
			const fetchNote = async () => {
				try {
					await window.grecaptcha.ready(async () => {
						const token = await window.grecaptcha.execute(
							process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY!,
							{ action: "load_note" }
						);

						const initialContent = await getInitialContent(
							noteId,
							token
						);
						loadContent(initialContent || "");
						setIsLoading(false);
					});
				} catch (e) {
					setError(
						"Failed to verify human user. Please refresh the page."
					);
					console.error(e);
					setIsLoading(false);
				}
			};

			fetchNote();
		};

		script.onerror = () => {
			setError(
				"Failed to load verification script. Please refresh the page."
			);
			setIsLoading(false);
		};

		document.head.appendChild(script);

		return () => {
			document.head.removeChild(script);
		};
	}, [noteId, loadContent]);

	if (error) {
		return (
			<div className="min-h-screen bg-black text-white flex items-center justify-center">
				<div className="bg-red-900/50 p-4 rounded-lg text-center">
					<p className="text-xl">{error}</p>
					<button
						onClick={() => window.location.reload()}
						className="mt-4 px-4 py-2 bg-red-800 rounded hover:bg-red-700 transition-colors"
					>
						Retry
					</button>
				</div>
			</div>
		);
	}

	if (isLoading) {
		return (
			<div className="min-h-screen bg-black text-white flex items-center justify-center">
				<div className="text-xl">Verifying human user...</div>
			</div>
		);
	}

	const activePreview = isLargeNote ? "edit" : previewMode;

	return (
		<div
			data-color-mode="dark"
			className="h-screen bg-black relative flex flex-col"
		>
			{showSaving && (
				<div className="fixed top-4 right-4 bg-gray-800 text-gray-300 px-4 py-2 rounded-full shadow-lg z-50 flex items-center gap-2">
					<div className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
					Saving...
				</div>
			)}
			{copyNotice && (
				<div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-gray-800 text-gray-300 px-4 py-2 rounded-full shadow-lg z-50 flex items-center gap-2">
					<div className="w-2 h-2 bg-blue-500 rounded-full"></div>
					{copyNotice}
				</div>
			)}
			{isLargeNote && (
				<div className="shrink-0 px-4 py-2 text-sm text-gray-300 bg-zinc-900 border-b border-zinc-800">
					This is in long note mode.
				</div>
			)}
			<Suspense
				fallback={
					<div className="text-gray-300">Loading editor...</div>
				}
			>
				<div
					className={`${styles.editor} ${isLargeNote ? styles.plainEditor : ""
						} flex-1 min-h-0`}
				>
					<MDEditor
						value={content}
						onChange={(value) => setContent(value || "")}
						height="100%"
						highlightEnable={!isLargeNote}
						preview={activePreview}
						commands={isLargeNote ? plainCommands : undefined}
						extraCommands={extraCommands}
						visibleDragbar={false}
						previewOptions={{
							rehypePlugins: [[rehypeSanitize]],
							components: {
								code: (
									props: React.HTMLAttributes<HTMLElement>
								) => {
									const { children, ...rest } = props;
									return (
										<CopyableText {...rest}>
											{children}
										</CopyableText>
									);
								},
							},
						}}
					/>
				</div>
			</Suspense>
		</div>
	);
}
