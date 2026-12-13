import type { ProductDataset, ReleaseReadiness, ValidationResult } from './types';

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): value is ObjectValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const has = (values: readonly unknown[], value: unknown) => values.includes(value);
const assetUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || /[\\\u0000-\u0020\u007f]/.test(value)) return false;
  try {
    const url = new URL(value, 'https://cardlab.invalid');
    if (value.startsWith('/'))
      return !value.startsWith('//') && url.origin === 'https://cardlab.invalid';
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
};
const imageKinds = ['real-scan', 'derived-visual', 'original-demo'];

/** Validate untrusted downloaded datasets before either drawing or publishing. */
export function validateDataset(value: unknown): ValidationResult {
  const errors: string[] = [];
  if (!object(value)) return { valid: false, errors: ['数据集必须是对象。'] };
  if (value.schemaVersion !== 1) errors.push('不支持的数据集 schemaVersion。');
  if (!has(['demo', 'real'], value.mode)) errors.push('数据集模式无效。');
  if (!nonempty(value.version)) errors.push('数据集版本不能为空。');
  if (!object(value.product)) errors.push('缺少商品信息。');
  else {
    for (const key of ['id', 'name', 'brand', 'series', 'language', 'market', 'packaging']) {
      if (!nonempty(value.product[key])) errors.push(`商品字段 ${key} 不能为空。`);
    }
    if (!has(['kpop', 'pokemon', 'basketball', 'football'], value.product.category))
      errors.push('商品分类无效。');
    if (
      !Number.isSafeInteger(value.product.packSize) ||
      (value.product.packSize as number) < 1 ||
      (value.product.packSize as number) > 100
    )
      errors.push('每包卡数必须为 1 至 100 的整数。');
  }

  const assets = new Map<string, ObjectValue>();
  if (!Array.isArray(value.imageAssets)) errors.push('缺少图像资产清单。');
  else
    for (const item of value.imageAssets) {
      if (
        !object(item) ||
        !nonempty(item.id) ||
        !assetUrl(item.url) ||
        !nonempty(item.sourceUrl) ||
        !has(['permission', 'license', 'original', 'unknown', 'quarantine'], item.usageBasis) ||
        typeof item.rightsCleared !== 'boolean' ||
        typeof item.sha256 !== 'string' ||
        !/^[a-f\d]{64}$/i.test(item.sha256) ||
        !has(imageKinds, item.kind)
      ) {
        errors.push('图像资产字段无效。');
        continue;
      }
      if (assets.has(item.id)) errors.push(`图像资产 ID 重复：${item.id}`);
      assets.set(item.id, item);
    }
  for (const [id, asset] of assets) {
    const seen = new Set([id]);
    let current = asset;
    while (current.derivedFrom !== undefined) {
      if (!nonempty(current.derivedFrom) || !assets.has(current.derivedFrom)) {
        errors.push(`图像衍生来源不存在：${id}`);
        break;
      }
      if (seen.has(current.derivedFrom)) {
        errors.push(`图像衍生来源形成循环：${id}`);
        break;
      }
      seen.add(current.derivedFrom);
      current = assets.get(current.derivedFrom)!;
    }
    if (asset.kind === 'derived-visual' && !asset.derivedFrom)
      errors.push(`衍生图像缺少原图：${id}`);
  }

  const materialIds = new Set<string>();
  if (!Array.isArray(value.materials) || value.materials.length === 0)
    errors.push('材质列表不能为空。');
  else
    for (const material of value.materials) {
      if (
        !object(material) ||
        !nonempty(material.id) ||
        !nonempty(material.name) ||
        !has(['matte', 'foil', 'holo', 'prism'], material.effect)
      ) {
        errors.push('材质字段无效。');
        continue;
      }
      if (materialIds.has(material.id)) errors.push(`材质 ID 重复：${material.id}`);
      materialIds.add(material.id);
      if (
        material.colors !== undefined &&
        (!Array.isArray(material.colors) || !material.colors.every(nonempty))
      )
        errors.push(`材质颜色无效：${material.id}`);
      for (const key of ['maskUrl', 'textureUrl'])
        if (material[key] !== undefined && !assetUrl(material[key]))
          errors.push(`材质资产链接无效：${material.id}`);
    }
  const cardIds = new Set<string>();
  if (!Array.isArray(value.cards) || value.cards.length === 0) errors.push('卡表不能为空。');
  else
    for (const card of value.cards) {
      if (
        !object(card) ||
        !['id', 'name', 'number', 'rarity', 'materialId', 'variantId', 'artworkKey'].every((key) =>
          nonempty(card[key]),
        )
      ) {
        errors.push('卡片字段无效。');
        continue;
      }
      const id = card.id as string;
      if (cardIds.has(id)) errors.push(`卡片 ID 重复：${id}`);
      cardIds.add(id);
      if (!materialIds.has(card.materialId as string)) errors.push(`卡片引用不存在的材质：${id}`);
      for (const key of ['imageAssetId', 'backImageAssetId'])
        if (card[key] !== undefined && (!nonempty(card[key]) || !assets.has(card[key] as string)))
          errors.push(`卡片引用不存在的图像：${id}/${key}`);
      if (card.imageKind !== undefined && !has(imageKinds, card.imageKind))
        errors.push(`卡片图像类型无效：${id}`);
      if (card.imageAssetId && card.imageKind !== assets.get(card.imageAssetId as string)?.kind)
        errors.push(`卡片和资产图像类型不一致：${id}`);
      if (
        card.artworkEvidenceIds !== undefined &&
        (!Array.isArray(card.artworkEvidenceIds) || !card.artworkEvidenceIds.every(nonempty))
      )
        errors.push(`卡片插画证据无效：${id}`);
      for (const key of ['imageUrl', 'backImageUrl', 'description'])
        if (card[key] !== undefined && typeof card[key] !== 'string')
          errors.push(`卡片字段 ${key} 无效：${id}`);
      for (const key of ['imageUrl', 'backImageUrl'])
        if (card[key] !== undefined && !assetUrl(card[key])) errors.push(`卡片图像链接无效：${id}`);
    }
  const evidence = new Map<string, ObjectValue>();
  if (!Array.isArray(value.evidence)) errors.push('缺少证据列表。');
  else
    for (const item of value.evidence) {
      if (
        !object(item) ||
        !nonempty(item.id) ||
        !nonempty(item.title) ||
        !has(['official', 'empirical', 'assumption'], item.type)
      ) {
        errors.push('证据字段无效。');
        continue;
      }
      if (evidence.has(item.id)) errors.push(`证据 ID 重复：${item.id}`);
      evidence.set(item.id, item);
      if (
        item.url !== undefined &&
        (typeof item.url !== 'string' || !/^https?:\/\//.test(item.url))
      )
        errors.push(`证据链接无效：${item.id}`);
    }
  if (!object(value.coverage)) errors.push('缺少覆盖情况。');
  else
    for (const key of [
      'cardsComplete',
      'materialsComplete',
      'packRulesComplete',
      'probabilitiesComplete',
      'rightsCleared',
    ])
      if (typeof value.coverage[key] !== 'boolean') errors.push(`覆盖字段 ${key} 必须是布尔值。`);

  if (!object(value.rules)) errors.push('缺少抽取规则。');
  else {
    if (!nonempty(value.rules.modelVersion)) errors.push('概率模型版本不能为空。');
    if (value.rules.kind !== 'slot-weighted') errors.push('不支持的概率模型。');
    if (value.rules.independentPacks !== true)
      errors.push('当前模型仅支持独立卡包，不支持盒内保底。');
    const slots = value.rules.slots;
    if (!Array.isArray(slots) || slots.length === 0) errors.push('卡位规则不能为空。');
    else {
      const slotIds = new Set<string>();
      let cardCount = 0;
      for (const slot of slots) {
        if (!object(slot) || !nonempty(slot.id) || !nonempty(slot.label)) {
          errors.push('卡位字段无效。');
          continue;
        }
        if (slotIds.has(slot.id)) errors.push(`卡位 ID 重复：${slot.id}`);
        slotIds.add(slot.id);
        if (
          !Number.isSafeInteger(slot.count) ||
          (slot.count as number) < 1 ||
          (slot.count as number) > 100
        )
          errors.push(`卡位数量无效：${slot.id}`);
        else cardCount += slot.count as number;
        if (slot.semantics !== 'weighted-card-per-slot')
          errors.push(`卡位事件语义无效：${slot.id}`);
        if (!has(['official', 'estimated', 'assumed', 'mixed'], slot.basis))
          errors.push(`概率依据无效：${slot.id}`);
        if (
          !Array.isArray(slot.evidenceIds) ||
          slot.evidenceIds.length === 0 ||
          !slot.evidenceIds.every(nonempty)
        )
          errors.push(`卡位缺少证据：${slot.id}`);
        else
          for (const id of slot.evidenceIds)
            if (!evidence.has(id)) errors.push(`卡位引用不存在的证据：${slot.id}/${id}`);
        if (!Array.isArray(slot.entries) || slot.entries.length === 0)
          errors.push(`卡池不能为空：${slot.id}`);
        else {
          const poolIds = new Set<string>();
          let total = 0;
          for (const entry of slot.entries) {
            if (
              !object(entry) ||
              !nonempty(entry.cardId) ||
              !Number.isFinite(entry.weight) ||
              (entry.weight as number) <= 0
            ) {
              errors.push(`卡池权重无效：${slot.id}`);
              continue;
            }
            if (!cardIds.has(entry.cardId))
              errors.push(`卡池引用当前商品之外的卡片：${slot.id}/${entry.cardId}`);
            if (poolIds.has(entry.cardId))
              errors.push(`同一卡位卡片重复：${slot.id}/${entry.cardId}`);
            poolIds.add(entry.cardId);
            total += entry.weight as number;
          }
          if (!Number.isFinite(total) || total <= 0) errors.push(`卡位权重和无效：${slot.id}`);
          if (slot.basis === 'mixed') {
            if (!Array.isArray(slot.categoryRules) || slot.categoryRules.length === 0)
              errors.push(`混合模型缺少类别概率：${slot.id}`);
            else {
              const grouped = new Set<string>();
              const weights = new Map(
                slot.entries.filter(object).map((entry) => [entry.cardId, entry.weight]),
              );
              let probabilitySum = 0;
              for (const category of slot.categoryRules) {
                if (
                  !object(category) ||
                  !nonempty(category.id) ||
                  !nonempty(category.label) ||
                  !Array.isArray(category.cardIds) ||
                  category.cardIds.length === 0 ||
                  !category.cardIds.every(nonempty) ||
                  !Number.isFinite(category.probability) ||
                  (category.probability as number) <= 0 ||
                  (category.probability as number) > 1 ||
                  category.withinCategory !== 'uniform-assumption' ||
                  !Array.isArray(category.evidenceIds) ||
                  category.evidenceIds.length === 0 ||
                  !category.evidenceIds.every(nonempty)
                ) {
                  errors.push(`混合模型类别无效：${slot.id}`);
                  continue;
                }
                probabilitySum += category.probability as number;
                for (const id of category.evidenceIds)
                  if (!evidence.has(id)) errors.push(`类别证据不存在：${slot.id}/${id}`);
                for (const id of category.cardIds) {
                  if (grouped.has(id)) errors.push(`类别卡池重叠：${slot.id}/${id}`);
                  grouped.add(id);
                  const actual = Number(weights.get(id)) / total;
                  const expected = (category.probability as number) / category.cardIds.length;
                  if (!Number.isFinite(actual) || Math.abs(actual - expected) > 1e-10)
                    errors.push(`类别概率与卡片权重不一致：${slot.id}/${id}`);
                }
              }
              if (Math.abs(probabilitySum - 1) > 1e-10)
                errors.push(`类别概率之和必须为 1：${slot.id}`);
              if (grouped.size !== poolIds.size || [...poolIds].some((id) => !grouped.has(id)))
                errors.push(`类别必须完整覆盖当前卡位：${slot.id}`);
            }
          }
        }
      }
      if (!object(value.product) || cardCount !== value.product.packSize)
        errors.push('卡位数量之和必须等于当前商品每包卡数。');
    }
  }
  return { valid: errors.length === 0, errors };
}

/** Real data can include explicit modeling assumptions, never hidden guesses. */
export function getReleaseReadiness(value: unknown): ReleaseReadiness {
  const validation = validateDataset(value);
  if (!validation.valid) return { ready: false, reasons: validation.errors };
  const dataset = value as ProductDataset;
  const reasons: string[] = [];
  if (dataset.mode !== 'real' || dataset.product.demo === true)
    reasons.push('演示数据集不能发布到真实模式。');
  const coverageLabels = {
    cardsComplete: '卡表尚不完整。',
    materialsComplete: '材质映射尚不完整。',
    packRulesComplete: '装包规则尚不完整。',
    probabilitiesComplete: '当前模型所需概率依据尚不完整。',
    rightsCleared: '素材使用范围尚未核验。',
  };
  for (const key of Object.keys(coverageLabels) as (keyof typeof coverageLabels)[])
    if (!dataset.coverage[key]) reasons.push(coverageLabels[key]);
  const evidence = new Map(dataset.evidence.map((item) => [item.id, item]));
  const verified = (id: string, type: string, event: string) => {
    const item = evidence.get(id);
    return (
      item?.type === type &&
      item.reviewStatus === 'verified' &&
      item.event === event &&
      item.productId === dataset.product.id &&
      item.packaging === dataset.product.packaging &&
      item.excerpt?.trim() &&
      (type === 'assumption' || /^https?:\/\//.test(item.url ?? '')) &&
      item.retrievedAt &&
      Number.isFinite(Date.parse(item.retrievedAt))
    );
  };
  if (!dataset.evidence.some((item) => verified(item.id, 'official', 'pack-structure')))
    reasons.push('缺少当前包装已核验的官方装包结构。');
  const selectable = new Set(
    dataset.rules.slots.flatMap((slot) => slot.entries.map((entry) => entry.cardId)),
  );
  if (
    selectable.size !== dataset.cards.length ||
    dataset.cards.some((card) => !selectable.has(card.id))
  )
    reasons.push('真实卡表必须与完整可抽取卡池一致。');
  for (const slot of dataset.rules.slots) {
    if (slot.basis === 'official') {
      if (!slot.evidenceIds.some((id) => verified(id, 'official', 'card-per-slot')))
        reasons.push(`卡位「${slot.label}」缺少已核验的官方单卡概率。`);
    } else if (slot.basis === 'mixed') {
      if (!slot.evidenceIds.some((id) => verified(id, 'assumption', 'model-assumption')))
        reasons.push(`卡位「${slot.label}」缺少明确的池内均匀建模说明。`);
      for (const category of slot.categoryRules ?? [])
        if (!category.evidenceIds.some((id) => verified(id, 'official', 'category-per-slot')))
          reasons.push(`类别「${category.label}」缺少已核验的官方卡位概率。`);
    } else reasons.push(`卡位「${slot.label}」仍使用估计或假设概率。`);
  }
  const assets = new Map(dataset.imageAssets.map((asset) => [asset.id, asset]));
  const artworkCounts = new Map<string, number>();
  const artworkBySource = new Map<string, string>();
  for (const card of dataset.cards)
    artworkCounts.set(card.artworkKey, (artworkCounts.get(card.artworkKey) ?? 0) + 1);
  for (const card of dataset.cards) {
    const asset = card.imageAssetId ? assets.get(card.imageAssetId) : undefined;
    if (!asset) {
      reasons.push(`卡片「${card.name}」缺少可追溯卡图。`);
      continue;
    }
    if (card.imageUrl !== undefined && card.imageUrl !== asset.url)
      reasons.push(`卡片「${card.name}」展示图与已核验资产不一致。`);
    if (
      card.backImageUrl !== undefined &&
      (!card.backImageAssetId || card.backImageUrl !== assets.get(card.backImageAssetId)?.url)
    )
      reasons.push(`卡片「${card.name}」背图与已核验资产不一致。`);
    let origin = asset;
    while (origin.derivedFrom) origin = assets.get(origin.derivedFrom)!;
    const sourceHash = origin.sha256.toLowerCase();
    const knownArtwork = artworkBySource.get(sourceHash);
    if (knownArtwork && knownArtwork !== card.artworkKey)
      reasons.push(`卡片「${card.name}」相同图像的插画标识不一致。`);
    artworkBySource.set(sourceHash, card.artworkKey);
    const cardAssets = [asset];
    if (card.backImageAssetId) cardAssets.push(assets.get(card.backImageAssetId)!);
    for (const cardAsset of cardAssets) {
      let current: typeof asset | undefined = cardAsset;
      while (current) {
        if (
          !current.rightsCleared ||
          !has(['permission', 'license'], current.usageBasis) ||
          !/^https?:\/\//.test(current.sourceUrl) ||
          current.kind === 'original-demo'
        )
          reasons.push(`卡片「${card.name}」图像来源或使用依据尚未核验。`);
        current = current.derivedFrom ? assets.get(current.derivedFrom) : undefined;
      }
    }
    if (
      (artworkCounts.get(card.artworkKey) ?? 0) > 1 &&
      !card.artworkEvidenceIds?.some((id) => verified(id, 'official', 'artwork-sharing'))
    )
      reasons.push(`卡片「${card.name}」共享插画缺少已核验依据。`);
  }
  return { ready: reasons.length === 0, reasons };
}
