import { createContext, useContext, useState } from "react";
import { useMutation, useQuery } from "@apollo/client";
import AudioPlayer from "../components/AudioPlayer";
import { CATEGORY_LABELS } from "../meta";
import * as ops from "../admin";

const STATUS = { LIVE: "В эфире", HIDDEN: "Скрыт", CLOSED: "Закрыт" };
const ACTIONS = {
  STREAM_LIVE: "Вернул поток", STREAM_HIDDEN: "Скрыл поток", STREAM_CLOSED: "Закрыл поток",
  RESOLVE_REPORT: "Обработал жалобу", RESOLVE_REPORTS: "Обработал жалобы", DELETE_MESSAGE: "Удалил сообщение",
  BAN: "Заблокировал", UNBAN: "Разблокировал", ADD_MODERATOR: "Назначил модератора", REMOVE_MODERATOR: "Снял модератора",
};
const card = "rounded-2xl bg-sr-surface/80 p-4";
const input = "min-h-11 min-w-0 rounded-lg bg-[#051a12] px-3 text-sr-text";
const button = "min-h-11 rounded-full bg-sr-surface px-4 disabled:opacity-40";
const primary = "min-h-11 rounded-full bg-sr-green px-4 font-semibold text-[#051a12]";
const danger = "min-h-11 rounded-full bg-red-900/60 px-4";
const when = (iso) => new Date(iso).toLocaleString("ru-RU");

// Request options shared by every admin call (carries the admin token, if typed in).
const Admin = createContext(null);

function useAdminQuery(query, options) {
  const context = useContext(Admin);
  return useQuery(query, { ...options, context, fetchPolicy: "network-only", pollInterval: 30_000 });
}

function useAct() {
  const context = useContext(Admin);
  const [error, setError] = useState("");
  const [moderate] = useMutation(ops.MODERATE);
  const [resolveAll] = useMutation(ops.RESOLVE_ALL);
  const [deleteMessage] = useMutation(ops.DELETE_MESSAGE);
  const [ban] = useMutation(ops.BAN);
  const [unban] = useMutation(ops.UNBAN);
  const [addModerator] = useMutation(ops.ADD_MODERATOR);
  const [removeModerator] = useMutation(ops.REMOVE_MODERATOR);
  const mutations = { moderate, resolveAll, deleteMessage, ban, unban, addModerator, removeModerator };

  async function act(name, variables, question) {
    if (question && !window.confirm(question)) return false;
    try {
      await mutations[name]({ variables, context, refetchQueries: "active", awaitRefetchQueries: true });
      setError("");
      return true;
    } catch (e) {
      setError(e.graphQLErrors?.[0]?.message || "Не удалось выполнить действие.");
      return false;
    }
  }
  return [act, error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>];
}

function State({ query }) {
  if (query.error) return <p role="alert" className="text-red-300">Не удалось загрузить данные.</p>;
  if (!query.data) return <p className="text-sr-muted">Загрузка…</p>;
  return null;
}

function Chat({ streamId }) {
  const query = useAdminQuery(ops.CHAT, { variables: { streamId } });
  const [act, error] = useAct();
  const messages = query.data?.chatMessages;
  return (
    <div className="mt-3 max-h-64 space-y-2 overflow-y-auto rounded-xl bg-[#051a12] p-3">
      <State query={query} />
      {messages?.length === 0 && <p className="text-sm text-sr-muted">Сообщений нет.</p>}
      {messages?.map((m) => (
        <div key={m.id} className="flex items-center justify-between gap-2 text-sm">
          <p className="min-w-0 break-words"><span className="text-sr-muted">{m.userId.slice(0, 8)}:</span> {m.body}</p>
          <button className={danger} onClick={() => act("deleteMessage", { id: m.id }, "Удалить сообщение?")}>Удалить</button>
        </div>
      ))}
      {error}
    </div>
  );
}

function ModerationCard({ target, reports }) {
  const { stream: s, note, locked, openReports } = target;
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState("");
  const [act, error] = useAct();

  const setStatus = async (status, question) => {
    if (await act("moderate", { id: s.id, status, note: reason.trim() }, question)) setReason("");
  };
  const ban = async () => {
    if (reason.trim().length < 3) return window.alert("Напишите причину (не меньше 3 символов).");
    await act("ban", { userId: s.ownerId, reason: reason.trim() }, "Заблокировать владельца и скрыть все его потоки?");
  };

  return (
    <li className={card}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold">{s.name}</h3>
        <span className="text-sm text-sr-lime">{STATUS[s.status]}{locked && " модератором"} · 👥 {s.listeners} · жалоб: {openReports}</span>
      </div>
      <p className="text-sm text-sr-muted">{CATEGORY_LABELS[s.category]} · владелец <code className="break-all">{s.ownerId}</code></p>
      {s.description && <p className="mt-2 text-sm">{s.description}</p>}
      {note && <p className="mt-2 text-sm text-sr-muted">Примечание модератора: {note}</p>}
      {s.sourceUrl && <p className="mt-2 break-all text-sm text-sr-muted">{s.sourceUrl}</p>}
      {reports?.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-xl bg-[#051a12] p-3 text-sm">
          {reports.map((r) => <li key={r.id}>{r.reason} <span className="text-sr-muted">({r.userId.slice(0, 8)}, {when(r.createdAt)})</span></li>)}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {s.sourceUrl && <button className={button} onClick={() => setOpen(open === "audio" ? "" : "audio")}>Прослушать</button>}
        <button className={button} onClick={() => setOpen(open === "chat" ? "" : "chat")}>Чат</button>
      </div>
      {open === "audio" && <AudioPlayer src={s.sourceUrl} name={s.name} />}
      {open === "chat" && <Chat streamId={s.id} />}
      <input className={`${input} mt-3 w-full`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Причина или примечание" aria-label="Причина" />
      <div className="mt-2 flex flex-wrap gap-2">
        {s.status !== "HIDDEN" && <button className={button} onClick={() => setStatus("HIDDEN", "Скрыть поток?")}>Скрыть</button>}
        {s.status !== "CLOSED" && <button className={danger} onClick={() => setStatus("CLOSED", "Закрыть поток?")}>Закрыть</button>}
        {s.status !== "LIVE" && <button className={primary} onClick={() => setStatus("LIVE", "Вернуть поток в эфир?")}>Вернуть</button>}
        {openReports > 0 && <button className={button} onClick={() => act("resolveAll", { streamId: s.id }, "Отметить жалобы обработанными?")}>Жалобы обработаны</button>}
        <button className={danger} onClick={ban}>Заблокировать владельца</button>
      </div>
      {error}
    </li>
  );
}

function Reports() {
  const query = useAdminQuery(ops.REPORT_GROUPS);
  const groups = query.data?.reportGroups;
  return (
    <>
      <State query={query} />
      {groups?.length === 0 && <p className="text-sr-muted">Новых жалоб нет.</p>}
      <ul className="space-y-4">{groups?.map((g) => <ModerationCard key={g.target.stream.id} target={g.target} reports={g.reports} />)}</ul>
    </>
  );
}

function Streams() {
  const [filters, setFilters] = useState({ status: "", category: "", text: "", ownerId: "", page: 1 });
  const set = (key) => (e) => setFilters({ ...filters, [key]: e.target.value, page: 1 });
  const variables = Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, v || null]));
  const query = useAdminQuery(ops.MODERATION_STREAMS, { variables });
  const page = query.data?.moderationStreams;
  const pages = page ? Math.max(1, Math.ceil(page.total / page.pageSize)) : 1;
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <select className={input} value={filters.status} onChange={set("status")} aria-label="Статус">
          <option value="">Все статусы</option>
          {Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className={input} value={filters.category} onChange={set("category")} aria-label="Категория">
          <option value="">Все категории</option>
          {Object.entries(CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <input className={input} value={filters.text} onChange={set("text")} placeholder="Название или описание" aria-label="Поиск" />
        <input className={input} value={filters.ownerId} onChange={set("ownerId")} placeholder="ID владельца" aria-label="ID владельца" />
      </div>
      <State query={query} />
      {page?.items.length === 0 && <p className="text-sr-muted">Ничего не найдено.</p>}
      <ul className="space-y-4">{page?.items.map((t) => <ModerationCard key={t.stream.id} target={t} />)}</ul>
      {pages > 1 && (
        <nav aria-label="Страницы" className="mt-4 flex items-center justify-center gap-4">
          <button className={button} disabled={page.page <= 1} onClick={() => setFilters({ ...filters, page: page.page - 1 })}>← Назад</button>
          <span className="text-sm text-sr-muted">{page.page} / {pages}</span>
          <button className={button} disabled={page.page >= pages} onClick={() => setFilters({ ...filters, page: page.page + 1 })}>Вперёд →</button>
        </nav>
      )}
    </>
  );
}

function UserForm({ placeholder, label, onSubmit }) {
  const [userId, setUserId] = useState("");
  return (
    <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); if (await onSubmit(userId.trim())) setUserId(""); }}>
      <input className={`${input} flex-1`} value={userId} onChange={(e) => setUserId(e.target.value)} required placeholder={placeholder} aria-label={placeholder} />
      <button className={primary}>{label}</button>
    </form>
  );
}

function Users({ isAdmin }) {
  const query = useAdminQuery(ops.USERS);
  const [act, error] = useAct();
  return (
    <div className="space-y-4">
      <State query={query} />
      <section className={card}>
        <h3 className="font-semibold">Заблокированные</h3>
        {query.data?.bannedUsers.map((u) => (
          <div key={u.userId} className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
            <p><code className="break-all">{u.userId}</code> · {u.reason} <span className="text-sr-muted">({when(u.createdAt)})</span></p>
            <button className={button} onClick={() => act("unban", { userId: u.userId }, "Разблокировать? Потоки останутся скрытыми.")}>Разблокировать</button>
          </div>
        ))}
      </section>
      <section className={card}>
        <h3 className="font-semibold">Модераторы</h3>
        {query.data?.moderators.map((m) => (
          <div key={m.userId} className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
            <code className="break-all">{m.userId}</code>
            {isAdmin && <button className={danger} onClick={() => act("removeModerator", { userId: m.userId }, "Снять модератора?")}>Снять</button>}
          </div>
        ))}
        {isAdmin
          ? <UserForm placeholder="ID пользователя" label="Назначить" onSubmit={(userId) => act("addModerator", { userId })} />
          : <p className="mt-2 text-sm text-sr-muted">Назначать модераторов можно только с токеном администратора.</p>}
      </section>
      {error}
    </div>
  );
}

function Log() {
  const query = useAdminQuery(ops.LOG);
  return (
    <>
      <State query={query} />
      {query.data?.moderationLog.length === 0 && <p className="text-sr-muted">Журнал пуст.</p>}
      <ul className="space-y-2">
        {query.data?.moderationLog.map((e) => (
          <li key={e.id} className="rounded-lg bg-sr-surface/60 p-3 text-sm">
            <p>{ACTIONS[e.action] || e.action} <code className="break-all">{e.targetId}</code></p>
            {e.note && <p className="break-words">{e.note}</p>}
            <p className="text-sr-muted">{when(e.createdAt)} · {e.actor === "token" ? "токен администратора" : e.actor}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

function Stats() {
  const query = useAdminQuery(ops.ADMIN_STATS);
  const s = query.data?.adminStats;
  if (!s) return <State query={query} />;
  const tiles = [["В эфире", s.liveStreams], ["Слушают", s.listeners], ["Жалобы", s.openReports], ["Скрыты и закрыты", s.restrictedStreams], ["Блокировки", s.bannedUsers]];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {tiles.map(([label, value]) => (
        <div key={label} className={card}><dt className="text-sm text-sr-muted">{label}</dt><dd className="text-2xl font-bold">{value}</dd></div>
      ))}
    </dl>
  );
}

const TABS = [["reports", "Жалобы"], ["streams", "Потоки"], ["users", "Пользователи"], ["log", "Журнал"]];

export default function AdminPage() {
  // The token stays in memory only: reloading the page forgets it.
  const [token, setToken] = useState("");
  const [typed, setTyped] = useState("");
  const [tab, setTab] = useState("reports");
  const context = token ? { headers: { "x-radio-moderator-token": token } } : {};
  const { data, loading, error } = useQuery(ops.ME, { context, fetchPolicy: "no-cache" });
  const me = data?.me;

  if (loading) return <p className="text-sr-muted">Загрузка…</p>;
  if (error) return <p role="alert">Не удалось проверить доступ.</p>;

  if (!me?.isModerator) {
    return (
      <form className={`${card} mx-auto max-w-md space-y-3`} onSubmit={(e) => { e.preventDefault(); setToken(typed.trim()); }}>
        <h2 className="text-2xl font-bold">Админ-панель</h2>
        {me?.userId
          ? <p className="text-sm">Ваш ID: <code className="break-all">{me.userId}</code>. Передайте его администратору, чтобы получить роль модератора.</p>
          : <p className="text-sm">Модераторы входят через обычный аккаунт Sparrow (кнопка «Войти»).</p>}
        <label className="block">Токен администратора
          <input type="password" autoComplete="off" className={`${input} mt-1 w-full`} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        {token && <p role="alert" className="text-sm text-red-300">Токен не подошёл.</p>}
        <button className={primary}>Войти по токену</button>
      </form>
    );
  }

  return (
    <Admin.Provider value={context}>
      <section className="space-y-4">
        <h2 className="text-2xl font-bold">Админ-панель</h2>
        <Stats />
        <div role="group" aria-label="Разделы" className="flex flex-wrap gap-2">
          {TABS.map(([key, label]) => <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)} className={tab === key ? primary : button}>{label}</button>)}
        </div>
        {tab === "reports" && <Reports />}
        {tab === "streams" && <Streams />}
        {tab === "users" && <Users isAdmin={me.isAdmin} />}
        {tab === "log" && <Log />}
      </section>
    </Admin.Provider>
  );
}
