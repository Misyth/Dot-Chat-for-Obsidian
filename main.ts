import {
	Component,
	MarkdownRenderer,
	Plugin,
	TextFileView,
	WorkspaceLeaf,
	moment,
	setIcon,
} from "obsidian";

const VIEW_TYPE_CHAT = "chat-note-view";
const EXTENSION = "chat";
const MARKER = /^<!--msg:(\S+?)(?: reply:(\S+?))?-->\s*$/;

interface ChatMessage {
	time: string;
	text: string;
	reply?: string;
}

function parse(data: string): ChatMessage[] {
	const messages: ChatMessage[] = [];
	let current: ChatMessage | null = null;
	let buffer: string[] = [];

	const flush = () => {
		if (current) {
			current.text = buffer.join("\n").trim();
			messages.push(current);
		}
		buffer = [];
	};

	for (const line of data.split("\n")) {
		const match = line.match(MARKER);
		if (match) {
			flush();
			current = { time: match[1], text: "" };
			if (match[2]) current.reply = match[2];
		} else {
			buffer.push(line);
		}
	}
	flush();
	return messages;
}

function serialize(messages: ChatMessage[]): string {
	return messages
		.map((m) => `<!--msg:${m.time}${m.reply ? ` reply:${m.reply}` : ""}-->\n${m.text}\n`)
		.join("\n");
}

function snippet(text: string, max = 100): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > max ? flat.slice(0, max) + "\u2026" : flat;
}

class ChatView extends TextFileView {
	private messages: ChatMessage[] = [];
	private renderComponent: Component | null = null;
	private messageEls = new Map<string, HTMLElement>();
	private replyingTo: ChatMessage | null = null;

	private listEl!: HTMLElement;
	private replyBarEl!: HTMLElement;
	private inputEl!: HTMLTextAreaElement;

	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_CHAT;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "Chat";
	}

	getIcon(): string {
		return "message-square";
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("chat-note-root");

		this.listEl = root.createDiv({ cls: "chat-note-list" });

		const wrap = root.createDiv({ cls: "chat-note-composer-wrap" });
		this.replyBarEl = wrap.createDiv({ cls: "chat-note-replybar" });
		this.replyBarEl.hide();

		const composer = wrap.createDiv({ cls: "chat-note-composer" });
		this.inputEl = composer.createEl("textarea", {
			cls: "chat-note-input",
			attr: {
				placeholder: "Write a message\u2026  (Enter to send, Shift+Enter for new line)",
				rows: "1",
			},
		});
		const sendBtn = composer.createEl("button", {
			cls: "chat-note-send mod-cta",
			attr: { "aria-label": "Send" },
		});
		setIcon(sendBtn, "send");

		this.inputEl.addEventListener("input", () => this.autosize());
		this.inputEl.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
				e.preventDefault();
				void this.send();
			} else if (e.key === "Escape" && this.replyingTo) {
				e.preventDefault();
				this.setReplyTarget(null);
			}
		});
		sendBtn.addEventListener("click", () => void this.send());

		await this.renderAll();
	}

	async onClose(): Promise<void> {
		this.renderComponent?.unload();
	}

	/* TextFileView hooks */

	getViewData(): string {
		return serialize(this.messages);
	}

	setViewData(data: string, _clear: boolean): void {
		this.messages = parse(data);
		this.setReplyTarget(null);
		void this.renderAll();
	}

	clear(): void {
		this.messages = [];
		this.messageEls.clear();
		this.listEl?.empty();
	}

	/* Reply state */

	private setReplyTarget(message: ChatMessage | null): void {
		this.replyingTo = message;
		if (!this.replyBarEl) return;

		this.replyBarEl.empty();
		if (!message) {
			this.replyBarEl.hide();
			return;
		}
		this.replyBarEl.show();

		const icon = this.replyBarEl.createSpan({ cls: "chat-note-replybar-icon" });
		setIcon(icon, "corner-up-left");

		const text = this.replyBarEl.createDiv({ cls: "chat-note-replybar-text" });
		text.createDiv({ cls: "chat-note-replybar-label", text: "Replying to" });
		text.createDiv({ cls: "chat-note-replybar-snippet", text: snippet(message.text) });

		const cancel = this.replyBarEl.createSpan({
			cls: "chat-note-replybar-cancel clickable-icon",
			attr: { "aria-label": "Cancel reply" },
		});
		setIcon(cancel, "x");
		cancel.addEventListener("click", () => {
			this.setReplyTarget(null);
			this.inputEl.focus();
		});

		this.inputEl.focus();
	}

	/* Rendering */

	private async renderAll(): Promise<void> {
		if (!this.listEl) return;

		this.renderComponent?.unload();
		this.renderComponent = new Component();
		this.renderComponent.load();

		this.listEl.empty();
		this.messageEls.clear();

		if (this.messages.length === 0) {
			this.listEl.createDiv({ cls: "chat-note-empty", text: "No messages yet. Say something!" });
		}
		for (const m of this.messages) {
			await this.renderMessage(m);
		}
		this.scrollToBottom();
	}

	private async renderMessage(message: ChatMessage): Promise<void> {
		const row = this.listEl.createDiv({ cls: "chat-note-message" });
		this.messageEls.set(message.time, row);

		const header = row.createDiv({ cls: "chat-note-meta" });
		header.createSpan({
			cls: "chat-note-time",
			text: moment(message.time).format("MMM D, HH:mm"),
		});

		const actions = header.createDiv({ cls: "chat-note-actions" });

		const replyBtn = actions.createSpan({
			cls: "chat-note-action clickable-icon",
			attr: { "aria-label": "Reply" },
		});
		setIcon(replyBtn, "corner-up-left");
		replyBtn.addEventListener("click", () => this.setReplyTarget(message));

		const del = actions.createSpan({
			cls: "chat-note-action clickable-icon",
			attr: { "aria-label": "Delete message" },
		});
		setIcon(del, "trash-2");
		del.addEventListener("click", () => {
			const idx = this.messages.indexOf(message);
			if (idx === -1) return;
			this.messages.splice(idx, 1);
			if (this.replyingTo === message) this.setReplyTarget(null);
			this.requestSave();
			void this.renderAll();
		});

		if (message.reply) {
			const parent = this.messages.find((m) => m.time === message.reply);
			const quote = row.createDiv({ cls: "chat-note-quote" });
			if (parent) {
				quote.addClass("is-clickable");
				quote.createDiv({
					cls: "chat-note-quote-time",
					text: moment(parent.time).format("MMM D, HH:mm"),
				});
				quote.createDiv({ cls: "chat-note-quote-text", text: snippet(parent.text) });
				quote.addEventListener("click", () => this.scrollToMessage(parent.time));
			} else {
				quote.addClass("is-missing");
				quote.createDiv({ cls: "chat-note-quote-text", text: "Original message deleted" });
			}
		}

		const body = row.createDiv({ cls: "chat-note-body markdown-rendered" });
		await MarkdownRenderer.render(
			this.app,
			message.text,
			body,
			this.file?.path ?? "",
			this.renderComponent ?? this
		);
	}

	private scrollToMessage(id: string): void {
		const el = this.messageEls.get(id);
		if (!el) return;
		el.scrollIntoView({ block: "center", behavior: "smooth" });
		el.addClass("chat-note-flash");
		window.setTimeout(() => el.removeClass("chat-note-flash"), 1500);
	}

	private scrollToBottom(): void {
		const go = () => {
			this.listEl.scrollTop = this.listEl.scrollHeight;
		};
		go();
		requestAnimationFrame(go);
		window.setTimeout(go, 100);
	}

	private autosize(): void {
		this.inputEl.style.height = "auto";
		this.inputEl.style.height = Math.min(this.inputEl.scrollHeight, 200) + "px";
	}

	private async send(): Promise<void> {
		const text = this.inputEl.value.trim();
		if (!text) return;

		const message: ChatMessage = { time: new Date().toISOString(), text };
		if (this.replyingTo) message.reply = this.replyingTo.time;

		this.messages.push(message);
		this.requestSave();

		this.inputEl.value = "";
		this.autosize();
		this.setReplyTarget(null);

		this.listEl.querySelector(".chat-note-empty")?.remove();
		await this.renderMessage(message);
		this.scrollToBottom();
		this.inputEl.focus();
	}
}

export default class ChatNotesPlugin extends Plugin {
	async onload(): Promise<void> {
		this.registerView(VIEW_TYPE_CHAT, (leaf) => new ChatView(leaf));
		this.registerExtensions([EXTENSION], VIEW_TYPE_CHAT);

		this.addRibbonIcon("message-square", "New chat note", () => void this.createChatNote());

		this.addCommand({
			id: "new-chat-note",
			name: "Create new chat note",
			callback: () => void this.createChatNote(),
		});
	}

	private async createChatNote(): Promise<void> {
		const active = this.app.workspace.getActiveFile();
		const folder = this.app.fileManager.getNewFileParent(active?.path ?? "");
		const prefix = folder.path === "/" || folder.path === "" ? "" : folder.path + "/";

		let path = `${prefix}Chat.${EXTENSION}`;
		for (let i = 1; this.app.vault.getAbstractFileByPath(path); i++) {
			path = `${prefix}Chat ${i}.${EXTENSION}`;
		}

		const file = await this.app.vault.create(path, "");
		await this.app.workspace.getLeaf(true).openFile(file);
	}
}
