import { useTranslation } from 'react-i18next';
import bodyStyles from '../components/QuotaBody.module.scss';
import type { PlanBadge } from './accountPlan';
import styles from './PlanBadges.module.scss';

/** The gold and platinum badges of the account details, plus a neutral one for other plans. */
const TIER_CLASS: Record<PlanBadge['tier'], string> = {
  elite: bodyStyles.elitePlanValue,
  premium: bodyStyles.premiumPlanValue,
  plain: styles.plain,
};

export function PlanBadges({ badges }: { badges: readonly PlanBadge[] }) {
  const { t } = useTranslation();
  return badges.map(({ label, tier }) => (
    <span
      key={label}
      className={TIER_CLASS[tier]}
      title={t('quota_management.plan_title', { plan: label })}
    >
      {label}
    </span>
  ));
}
