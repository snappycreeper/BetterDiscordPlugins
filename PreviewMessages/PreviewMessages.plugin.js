/**
 * @name PreviewMessages
 * @author SnappyCreeper
 * @description Instantly preview how your message will look before sending it. (Original by TheCommieAxolotl)
 * @version 1.1.0
 * @authorId 1031925360239058974
 * @source https://github.com/snappycreeper/BetterDiscordPlugins/tree/main/PreviewMessages
 * @updateurl https://raw.githubusercontent.com/snappycreeper/BetterDiscordPlugins/main/PreviewMessages/PreviewMessages.plugin.js
 */

const CHANNEL_MESSAGE_DRAFT = 0;

const getImageSize = (url) => new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve({});
    image.src = url;
});

const createAttachmentPreview = async (upload, id) => {
    const { file } = upload.item;
    const objectUrl = URL.createObjectURL(file);
    const imageSize = upload.isImage ? await getImageSize(objectUrl) : {};

    return {
        objectUrl,
        attachment: {
            id,
            filename: upload.spoiler ? `SPOILER_${upload.filename}` : upload.filename,
            size: file.size,
            spoiler: upload.spoiler,
            // Discord adds size parameters to attachment URLs, which breaks blob URLs. The "#" keeps
            // them out of the URL it loads. content_type is left unset so it goes by the filename.
            url: `${objectUrl}#`,
            proxy_url: `${objectUrl}#`,
            ...imageSize
        }
    };
};

module.exports = class PreviewMessage {
    start() {
        this.previewUrls = new Map();
        this.dispatcher = BdApi.Webpack.getByKeys("dispatch", "subscribe", { searchExports: true });
        this.handleMessageDelete = ({ id }) => this.releasePreview(id);
        this.dispatcher?.subscribe("MESSAGE_DELETE", this.handleMessageDelete);
        this.patch();
    }

    stop() {
        BdApi.Patcher.unpatchAll("PreviewMessage");
        this.dispatcher?.unsubscribe("MESSAGE_DELETE", this.handleMessageDelete);
        [...this.previewUrls.keys()].forEach((messageId) => this.releasePreview(messageId));
    }

    releasePreview(messageId) {
        this.previewUrls.get(messageId)?.forEach((url) => URL.revokeObjectURL(url));
        this.previewUrls.delete(messageId);
    }

    patch() {
        const { Webpack, React, Patcher, Components, UI } = BdApi;

        const ChatButtonsGroup = Webpack.getBySource("isSubmitButtonEnabled", ".A.getActiveOption(")?.A;
        const ChatButton = Webpack.getBySource("CHAT_INPUT_BUTTON_NOTIFICATION", "animated.div")?.A;

        if (!ChatButtonsGroup || !ChatButton) {
            console.error("[PreviewMessages] Discord modules not found.", { ChatButtonsGroup, ChatButton });
            UI.showToast("PreviewMessages: couldn't add the preview button. Discord may have updated.", { type: "error" });
            return;
        }

        Patcher.after("PreviewMessage", ChatButtonsGroup, "type", (_, args, res) => {
            if (
                !args[0].disabled &&
                args[0].type.analyticsName === "normal" &&
                res?.props?.children &&
                Array.isArray(res.props.children)
            ) {
                if (res.props.children.some(child =>
                    child?.props?.className === "pm-preview-btn" ||
                    child?.props?.children?.props?.className === "pm-preview-btn"
                )) return;

                const button = React.createElement(
                    ChatButton,
                    null,
                    React.createElement(
                        "svg",
                        {
                            width: "24",
                            height: "24",
                            viewBox: "0 0 24 24",
                            fill: "none",
                            stroke: "currentColor",
                            strokeWidth: "2"
                        },
                        React.createElement("path", {
                            d: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"
                        }),
                        React.createElement("circle", {
                            cx: "12",
                            cy: "12",
                            r: "3"
                        })
                    )
                );

                const wrapper = React.createElement(
                    "div",
                    {
                        className: "pm-preview-btn",
                        onClick: (e) => {
                            e.preventDefault();
                            this.sendPreview();
                        },
                        style: { padding: "5px", display: "flex" }
                    },
                    button
                );

                const withTooltip = React.createElement(
                    Components.Tooltip,
                    { text: "Preview Message" },
                    (props) => React.createElement("div", { ...props }, wrapper)
                );

                res.props.children.unshift(withTooltip);
            }
        });
    }

    async sendPreview() {
        const { Webpack, UI } = BdApi;

        const SelectedChannelStore = Webpack.getModule(m => m.getChannelId && m.getLastSelectedChannelId);
        const DraftStore = Webpack.getModule(m => m.getDraft);
        const MessageActions = Webpack.getModule(m => m.receiveMessage && m.sendBotMessage);
        const UploadStore = Webpack.getStore("UploadAttachmentStore");
        const createBotMessage = Webpack.getModule(Webpack.Filters.byStrings('username:"Clyde"'), { searchExports: true });

        if (!SelectedChannelStore || !DraftStore || !MessageActions || !UploadStore || !createBotMessage) {
            return UI.showToast("Critical: Discord modules not found.", { type: "error" });
        }

        const channelID = SelectedChannelStore.getChannelId();
        const draft = DraftStore.getDraft(channelID, CHANNEL_MESSAGE_DRAFT) ?? "";
        const uploads = UploadStore.getUploads(channelID, CHANNEL_MESSAGE_DRAFT).filter(upload => upload.item?.file);

        if (!draft.trim() && uploads.length === 0) {
            return UI.showToast("Type something first!", { type: "warn" });
        }

        try {
            const message = createBotMessage({ channelId: channelID, content: draft });
            const previews = await Promise.all(uploads.map((upload, index) =>
                createAttachmentPreview(upload, `-${BigInt(message.id) + BigInt(index)}`)
            ));

            this.previewUrls.set(message.id, previews.map(preview => preview.objectUrl));
            MessageActions.receiveMessage(channelID, {
                ...message,
                attachments: previews.map(preview => preview.attachment)
            });
        } catch (error) {
            console.error("[PreviewMessages] Couldn't build the preview.", error);
            UI.showToast("PreviewMessages: couldn't build the preview.", { type: "error" });
        }
    }
};

