import React from "react";
import {
  MessageCircleIcon,
  InstagramIcon,
  FacebookIcon,
  ImageIcon,
  UserIcon,
  UsersIcon,
  ClockIcon,
} from "lucide-react";
import { Conversation } from "../../types";
import { CustomTooltip } from "../ui/CustomTooltip";
import { SecureImage } from "../ui/SecureImage";
import { OlxChannelIcon } from "../../modules/olx/components/OlxChannelIcon";
interface ConversationItemProps {
  conversation: Conversation;
  // Responsável pela conversa (exibido só para admin)
  assigneeName?: string;
  // Departamento da conversa (só quando a empresa tem mais de um)
  departmentName?: string;
  // Número da empresa por onde a conversa acontece (só com mais de um)
  connectionLabel?: string;
  onClick: () => void;
}
type Channel = "whatsapp" | "instagram" | "messenger" | "olx";

export const ConversationItem: React.FC<ConversationItemProps> = ({
  conversation,
  assigneeName,
  departmentName,
  connectionLabel,
  onClick,
}) => {
  
  const CHANNEL_CONFIG: Record<
    Channel,
    {
      name: string;
      icon: JSX.Element;
      textColor: string;
    }
  > = {
    whatsapp: {
      name: "WhatsApp",
      icon: <MessageCircleIcon className="w-4 h-4 text-green-600" />,
      textColor: "text-green-600",
    },
    instagram: {
      name: "Instagram",
      icon: <InstagramIcon className="w-4 h-4 text-pink-600" />,
      textColor: "text-pink-600",
    },
    messenger: {
      name: "Messenger",
      icon: <FacebookIcon className="w-4 h-4 text-blue-600" />,
      textColor: "text-blue-600",
    },
    olx: {
      name: "OLX",
      icon: <OlxChannelIcon className="w-4 h-4 text-purple-600" />,
      textColor: "text-purple-600",
    },
  };

  // Canal que esta versão não conhece: mostra como WhatsApp em vez de quebrar
  const getChannelInfo = (channel: Channel) => {
    return CHANNEL_CONFIG[channel] ?? CHANNEL_CONFIG.whatsapp;
  };
  const channelInfo = getChannelInfo(conversation.channel);
  const visibleTag = conversation.tags?.[0];
  const hiddenTags = conversation.tags?.slice(1) ?? [];
  const hiddenTagsCount = hiddenTags.length;

  const getTimeAgo = (timestamp: string) => {
    const diff = Date.now() - new Date(timestamp).getTime();
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days > 0) return `há ${days}d`;
    if (hours > 0) return `há ${hours}h`;
    if (minutes > 0) return `há ${minutes} min`;
    return "agora";
  };
  // Grupo sem foto: ícone de pessoas no lugar das iniciais
  const initials = conversation.isGroup ? (
    <UsersIcon className="h-5 w-5" aria-hidden="true" />
  ) : (
    conversation.contactName
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2)
  );
  const renderLastMessage = () => {
    if (conversation.lastMessageType === "image") {
      return (
        <span className="flex items-center gap-1 text-sm text-gray-600 truncate">
          <ImageIcon className="w-4 h-4 text-gray-500" />
          <span className="truncate">
            {conversation.lastMessage || "Imagem"}
          </span>
        </span>
      );
    }
    return conversation.lastMessage;
  };

  const renderTagPill = (tag: NonNullable<Conversation["tags"]>[number]) => {
    if (!tag) return null;

    return (
      <span
        key={tag.id}
        title={tag.name}
        className="inline-block min-w-0 max-w-[120px] truncate rounded-full px-3 py-1 text-xs font-medium text-white select-none"
        style={{ backgroundColor: tag.color ?? "#0A84FF" }}
      >
        {tag.name}
      </span>
    );
  };

  return (
    <div
      onClick={onClick}
      className="p-4 hover:bg-gray-200/30 cursor-pointer transition-colors"
    >
      <div className="flex gap-3">
        <div className="w-12 h-12 rounded-full bg-[#0A84FF] text-white flex items-center justify-center font-medium flex-shrink-0 overflow-hidden">
          {conversation.contactAvatar ? (
            <SecureImage
              src={conversation.contactAvatar}
              alt={`Foto de ${conversation.contactName}`}
              className="w-full h-full object-cover"
              fallback={initials}
            />
          ) : (
            initials
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between mb-1">
            <h3 className="flex min-w-0 items-center gap-1 font-medium text-gray-900">
              {conversation.isGroup && (
                <UsersIcon
                  className="h-3.5 w-3.5 flex-shrink-0 text-gray-500"
                  aria-label="Grupo"
                />
              )}
              <span className="truncate">{conversation.contactName}</span>
            </h3>
            <span className="text-xs text-gray-500 flex-shrink-0 ml-2">
              {getTimeAgo(conversation.lastTimestamp)}
            </span>
          </div>
          <p className="text-sm text-gray-600 truncate mb-2">
            {renderLastMessage()}
          </p>
          {(assigneeName || departmentName) && (
            <p
              title={[
                assigneeName ? `Responsável: ${assigneeName}` : "",
                departmentName ? `Departamento: ${departmentName}` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
              className="mb-2 flex min-w-0 items-center gap-1 text-xs text-gray-500"
            >
              <UserIcon className="h-3.5 w-3.5 flex-shrink-0" />
              <span className="truncate">
                {[assigneeName, departmentName].filter(Boolean).join(" - ")}
              </span>
            </p>
          )}
          <div className="flex items-center gap-2 min-w-0 relative pr-10">
            <span
              title={
                connectionLabel
                  ? `Conversa pelo número ${connectionLabel}`
                  : undefined
              }
              className={`flex min-w-0 max-w-[45%] items-center gap-1 text-xs font-medium ${channelInfo.textColor} flex-shrink-0`}
            >
              {channelInfo.icon}
              <span className="truncate">
                {connectionLabel ?? channelInfo.name}
              </span>
            </span>
            {conversation.slaBreached && (
              <span
                title="O cliente aguarda a primeira resposta há mais tempo que o prazo definido"
                className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700"
              >
                <ClockIcon className="h-3.5 w-3.5" />
                SLA estourado
              </span>
            )}
            {visibleTag ? renderTagPill(visibleTag) : null}
            {hiddenTagsCount > 0 ? (
              <CustomTooltip
                side="top"
                align="start"
                text={
                  <div className="flex max-w-[220px] flex-wrap gap-2">
                    {hiddenTags.map((tag) => renderTagPill(tag))}
                  </div>
                }
              >
                <span className="inline-flex flex-shrink-0 cursor-default rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                  +{hiddenTagsCount}
                </span>
              </CustomTooltip>
            ) : null}

            {conversation.unreadCount > 0 && (
              <span className="absolute right-0 bg-[#0A84FF] text-white text-xs px-2 py-0.5 rounded-full">
                {conversation.unreadCount}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
