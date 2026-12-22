import { useState } from "react";
import { Alert, Button, Input, Modal, Popconfirm, Radio, Select, Space, Tooltip, Typography } from "antd";
import { DeleteOutlined, EditOutlined, PlusOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import type { ProfileKind } from "../api/profiles";
import { useMyStock } from "../store/myStock";
import { useSkillProfile } from "../store/skillProfile";
import type { ProfilesControl } from "../store/useProfileStore";

const { Text } = Typography;
const MAX_NAME = 80; // as in supabase/schema.sql

function useProfiles(kind: ProfileKind): ProfilesControl {
  const skills = useSkillProfile().profiles;
  const stock = useMyStock().profiles;
  return kind === "skills" ? skills : stock;
}

function ProfileSelect({ kind, width }: { kind: ProfileKind; width: number | string }) {
  const { t } = useTranslation();
  const p = useProfiles(kind);
  return (
    <Select
      aria-label={t(`profiles.${kind}`)}
      style={{ width }}
      value={p.activeId}
      loading={!p.ready && !p.loadError}
      disabled={p.profiles.length === 0}
      placeholder={p.ready ? t("profiles.none") : undefined}
      onChange={(v) => v && p.select(v)}
      options={p.profiles.map(({ id, name }) => ({ value: id, label: name }))}
    />
  );
}

/** Just the choice of the active profile, with its label (header gear, skills value). Hidden without a database. */
export function ProfileField({ kind }: { kind: ProfileKind }) {
  const { t } = useTranslation();
  const { configured } = useProfiles(kind);
  if (!configured) return null;
  return (
    <Space direction="vertical" size={2} style={{ width: "100%" }}>
      <Text strong>{t(`profiles.${kind}`)}</Text>
      <ProfileSelect kind={kind} width={260} />
    </Space>
  );
}

/** Choice and management of the profiles (skills and stock pages). Hidden without a database. */
export function ProfileBar({ kind }: { kind: ProfileKind }) {
  const { t } = useTranslation();
  const p = useProfiles(kind);
  const [dialog, setDialog] = useState<"create" | "rename" | null>(null);
  const [name, setName] = useState("");
  const [from, setFrom] = useState<"current" | "empty">("current");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!p.configured) return null;

  const { activeId } = p;
  const activeName = p.profiles.find((x) => x.id === activeId)?.name ?? "";
  const open = (mode: "create" | "rename") => {
    setName(mode === "rename" ? activeName : "");
    setFrom("current");
    setError(null);
    setDialog(mode);
  };
  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setDialog(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = () => {
    const clean = name.trim();
    if (!clean || busy) return;
    void attempt(() => (dialog === "rename" && activeId ? p.rename(activeId, clean) : p.create(clean, from)));
  };

  return (
    <Space direction="vertical" size={8} style={{ width: "100%", marginBottom: 12 }}>
      <Space wrap>
        <Text strong>{t(`profiles.${kind}`)}:</Text>
        <ProfileSelect kind={kind} width={260} />
        <Button icon={<PlusOutlined />} disabled={!p.ready} onClick={() => open("create")}>
          {t("profiles.create")}
        </Button>
        {activeId != null && p.ready && (
          <>
            <Tooltip title={t("profiles.rename")}>
              <Button icon={<EditOutlined />} aria-label={t("profiles.rename")} onClick={() => open("rename")} />
            </Tooltip>
            <Popconfirm
              title={t("profiles.removeConfirm", { name: activeName })}
              onConfirm={() => attempt(() => p.remove(activeId))}
            >
              <Button danger icon={<DeleteOutlined />} aria-label={t("profiles.remove")} loading={busy && !dialog} />
            </Popconfirm>
            {!p.saveError && <Text type="secondary">{t(p.saving ? "profiles.saving" : "profiles.saved")}</Text>}
          </>
        )}
      </Space>
      {p.ready && (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t(activeId == null ? "profiles.noneHint" : "profiles.sharedHint")}
        </Text>
      )}
      {p.saveError && (
        <Alert
          type="error"
          showIcon
          message={t("profiles.notSaved", { message: p.saveError })}
          action={
            <Button size="small" onClick={p.retry}>
              {t("profiles.retry")}
            </Button>
          }
        />
      )}
      {p.loadError && (
        <Alert
          type="warning"
          showIcon
          message={t("profiles.loadError", { message: p.loadError })}
          action={
            <Button size="small" onClick={() => void p.refresh()}>
              {t("profiles.retry")}
            </Button>
          }
        />
      )}
      {error && !dialog && <Alert type="error" showIcon closable message={error} onClose={() => setError(null)} />}
      <Modal
        open={dialog != null}
        title={t(dialog === "rename" ? "profiles.rename" : "profiles.create")}
        okText={t("profiles.ok")}
        cancelText={t("profiles.cancel")}
        okButtonProps={{ disabled: !name.trim() }}
        confirmLoading={busy}
        onOk={submit}
        onCancel={() => setDialog(null)}
        destroyOnHidden
      >
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Input
            autoFocus
            maxLength={MAX_NAME}
            value={name}
            placeholder={t("profiles.name")}
            aria-label={t("profiles.name")}
            onChange={(e) => setName(e.target.value)}
            onPressEnter={submit}
          />
          {dialog === "create" && (
            <Space wrap>
              <Text>{t("profiles.startFrom")}:</Text>
              <Radio.Group value={from} onChange={(e) => setFrom(e.target.value)}>
                <Radio value="current">{t("profiles.fromCurrent")}</Radio>
                <Radio value="empty">{t(kind === "skills" ? "profiles.emptySkills" : "profiles.emptyStock")}</Radio>
              </Radio.Group>
            </Space>
          )}
          {error && <Alert type="error" showIcon message={error} />}
        </Space>
      </Modal>
    </Space>
  );
}
