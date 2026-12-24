import { gql } from "@apollo/client";

const TARGET = "stream { id name description category status sourceUrl ownerId listeners } note locked openReports";

export const ME = gql`query Me { me { userId isModerator isAdmin } }`;
export const ADMIN_STATS = gql`
  query AdminStats { adminStats { liveStreams restrictedStreams listeners openReports bannedUsers } }`;
export const REPORT_GROUPS = gql`
  query ReportGroups { reportGroups { target { ${TARGET} } reports { id userId reason createdAt } } }`;
export const MODERATION_STREAMS = gql`
  query ModerationStreams($status: StreamStatus, $category: Category, $ownerId: ID, $text: String, $page: Int) {
    moderationStreams(status: $status, category: $category, ownerId: $ownerId, text: $text, page: $page) {
      total page pageSize items { ${TARGET} }
    }
  }`;
export const USERS = gql`
  query AdminUsers { bannedUsers { userId reason createdAt } moderators { userId createdAt } }`;
export const LOG = gql`
  query ModerationLog { moderationLog(limit: 100) { id actor action targetId note createdAt } }`;
export const CHAT = gql`
  query AdminChat($streamId: ID!) { chatMessages(streamId: $streamId) { id userId body createdAt } }`;

export const MODERATE = gql`
  mutation Moderate($id: ID!, $status: StreamStatus!, $note: String!) { moderateStream(id: $id, status: $status, note: $note) { id status } }`;
export const RESOLVE_ALL = gql`mutation ResolveAll($streamId: ID!) { resolveStreamReports(streamId: $streamId) }`;
export const DELETE_MESSAGE = gql`mutation AdminDeleteMessage($id: ID!) { deleteChatMessage(id: $id) }`;
export const BAN = gql`mutation Ban($userId: ID!, $reason: String!) { banUser(userId: $userId, reason: $reason) }`;
export const UNBAN = gql`mutation Unban($userId: ID!) { unbanUser(userId: $userId) }`;
export const ADD_MODERATOR = gql`mutation AddModerator($userId: ID!) { addModerator(userId: $userId) }`;
export const REMOVE_MODERATOR = gql`mutation RemoveModerator($userId: ID!) { removeModerator(userId: $userId) }`;
