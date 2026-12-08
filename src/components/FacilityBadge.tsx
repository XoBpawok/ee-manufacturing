import { Button, Space, Tooltip, Typography } from "antd";
import { BankOutlined } from "@ant-design/icons";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { GameData } from "../api/types";
import { facilityBonuses, facilityName } from "../domain/facility";
import { useFacilityProfile } from "../store/facilityProfile";
import { useChannelEffect } from "./FacilityCard";

const { Text } = Typography;

/** Calculator control: the player's structure and its bonus for the chosen item; links to the setup. */
export function FacilityBadge({ data, itemId }: { data: GameData; itemId: number }) {
  const { t, i18n } = useTranslation();
  const { setup } = useFacilityProfile();
  const effect = useChannelEffect();
  const facilities = data.facilities;
  if (!facilities) return null;
  const building = facilities.buildings.find((b) => b.key === setup.building);
  const channel = data.recipeByItemId.get(itemId)?.facilityChannel;
  const points = channel ? (facilityBonuses(facilities, setup).get(channel) ?? 0) : 0;
  return (
    <Space direction="vertical" size={2}>
      <Text type="secondary">{t("facility.short")}</Text>
      <Tooltip
        title={
          channel
            ? `${t(`facility.channels.${channel}`)}: ${points > 0 ? effect(channel, points) : "—"}. ${t("facility.badgeHint")}`
            : `${t("facility.noChannel")} ${t("facility.badgeHint")}`
        }
      >
        <Link to="/facility">
          <Button icon={<BankOutlined />}>
            {building ? facilityName(building.names, i18n.language) : setup.building}
            {points > 0 && ` · ${effect(channel!, points)}`}
          </Button>
        </Link>
      </Tooltip>
    </Space>
  );
}
