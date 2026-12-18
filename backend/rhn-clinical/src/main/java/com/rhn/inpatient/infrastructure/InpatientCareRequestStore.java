package com.rhn.inpatient.infrastructure;

import com.rhn.shared.time.BusinessTime;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory.CatalogOperationalSnapshot;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory.MedicationSnapshot;
import com.rhn.platform.masterdata.api.ItemAttributeSnapshotDirectory;
import com.rhn.platform.masterdata.api.ItemStandardMappingDirectory;
import com.rhn.platform.masterdata.api.MedicationRouteDirectory;
import com.rhn.platform.masterdata.api.MedicationSemanticDirectory;
import com.rhn.platform.masterdata.api.OrderFrequencyDirectory;
import com.rhn.platform.numbering.api.BusinessNumberContext;
import com.rhn.platform.numbering.api.BusinessNumberGenerator;
import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.json.JsonCodec;
import com.rhn.shared.text.Strings;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.sql.Types;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;

/** Writes the shared CareRequest fact and its existing medication/service subtype. */
@Component
public class InpatientCareRequestStore {
    private static final String EMPTY_JSON_HASH =
            "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";

    private final CatalogLifecycleDirectory catalogDirectory;
    private final ItemAttributeSnapshotDirectory attributeDirectory;
    private final ItemStandardMappingDirectory mappingDirectory;
    private final MedicationRouteDirectory routeDirectory;
    private final JsonCodec jsonCodec;
    private final MedicationSemanticDirectory semantics;
    private final OrderFrequencyDirectory frequencies;
    private final NamedParameterJdbcTemplate jdbc;
    private final BusinessNumberGenerator numbers;

    public InpatientCareRequestStore(CatalogLifecycleDirectory catalogDirectory,
                                     ItemAttributeSnapshotDirectory attributeDirectory,
                                     ItemStandardMappingDirectory mappingDirectory,
                                     MedicationRouteDirectory routeDirectory,
                                     MedicationSemanticDirectory semantics, OrderFrequencyDirectory frequencies,
                                     JsonCodec jsonCodec,
                                     JdbcTemplate jdbcTemplate, BusinessNumberGenerator numbers) {
        this.numbers = numbers;
        this.semantics = semantics; this.frequencies = frequencies;
        this.catalogDirectory = catalogDirectory;
        this.attributeDirectory = attributeDirectory;
        this.mappingDirectory = mappingDirectory;
        this.routeDirectory = routeDirectory;
        this.jsonCodec = jsonCodec;
        this.jdbc = new NamedParameterJdbcTemplate(jdbcTemplate);
    }

    public Long create(CreateFact input) {
        Long requestId = GlobalIds.next();
        Instant now = Instant.now();
        LocalDate businessDate = BusinessTime.today();
        ResolvedItem resolved = resolve(input, businessDate);
        String requestKind = "NURSING".equals(input.orderCategory()) ? "CARE_ACTIVITY" : input.orderCategory();
        Long performerDepartmentId = "SERVICE".equals(input.orderCategory())
                && resolved.defaultDepartmentId() != null
                ? resolved.defaultDepartmentId() : input.departmentId();

        // Diagnostic applications are visible documents; medication and ordinary order lines use only IDs.
        String requestNo = "SERVICE".equals(input.orderCategory())
                && ("LABORATORY".equals(resolved.serviceType()) || "EXAMINATION".equals(resolved.serviceType()))
                ? numbers.next("service-request", new BusinessNumberContext(
                        input.tenantId(), input.organizationId(), performerDepartmentId)) : null;
        String priorityCode = defaultText(normalize(input.priorityCode()), "ROUTINE");
        BigDecimal serviceQuantity = "SERVICE".equals(input.orderCategory()) && input.quantity() != null
                ? input.quantity() : BigDecimal.ONE;
        BigDecimal totalAmount = resolved.unitPrice() == null ? null
                : ("SERVICE".equals(input.orderCategory())
                        ? resolved.unitPrice().multiply(serviceQuantity)
                        : resolved.unitPrice());
        MapSqlParameterSource values = new MapSqlParameterSource()
                .addValue("id", requestId).addValue("tenantId", input.tenantId())
                .addValue("residentId", input.residentId()).addValue("encounterId", input.encounterId())
                .addValue("requestNo", requestNo, Types.VARCHAR).addValue("requestKind", requestKind)
                .addValue("priorityCode", priorityCode)
                .addValue("catalogItemId", resolved.catalogItemId()).addValue("organizationId", input.organizationId())
                .addValue("departmentId", performerDepartmentId)
                .addValue("requestingOrganizationId", input.organizationId())
                .addValue("requestingDepartmentId", input.departmentId())
                .addValue("businessDate", businessDate)
                .addValue("authoredAt", now.atOffset(ZoneOffset.UTC), Types.TIMESTAMP_WITH_TIMEZONE)
                .addValue("actorId", input.actorId())
                .addValue("reason", Strings.trimToNull(input.instructions())).addValue("itemCode", resolved.itemCode())
                .addValue("itemName", resolved.itemName()).addValue("unitCode", resolved.unitCode())
                .addValue("localCode", resolved.localCode()).addValue("localName", resolved.localName())
                .addValue("adoptionId", resolved.adoptionId()).addValue("adoptionRevision", resolved.adoptionRevision())
                .addValue("priceId", resolved.priceId()).addValue("priceRevision", resolved.priceRevision())
                .addValue("priceType", resolved.priceType()).addValue("unitPrice", resolved.unitPrice())
                .addValue("totalAmount", totalAmount).addValue("currencyCode", resolved.currencyCode())
                .addValue("attributeSnapshot", resolved.attributeSnapshot()).addValue("attributeHash", resolved.attributeHash())
                .addValue("attributeResolvedAt", resolved.attributeResolvedAt().atOffset(ZoneOffset.UTC),
                        Types.TIMESTAMP_WITH_TIMEZONE)
                .addValue("mappingSnapshot", resolved.mappingSnapshot());
        jdbc.update("""
                insert into RHN_EX_CARE_REQ (
                    ID_CARE_REQ, REVISION, ID_TNT, ID_PAT, ID_ENC, CD_REQ_NO, SD_REQ_KIND,
                    SD_STATUS, CD_INTENT, CD_PRI, ID_CATALOG_ITEM, ID_ITEM_PKG,
                    ID_ORG_EXEC, ID_DEPT_EXEC, ID_ORG_REQ, ID_DEPT_REQ, DA_BIZ, DT_AUTHRD,
                    ID_USER_AUTHRD, DES_REASON, DT_CNCLD, ID_USER_CNCLD, DES_CANCEL_REASON,
                    CD_ITEM_SNAP, NA_ITEM_SNAP, CD_UNIT_SNAP,
                    CD_LOCAL_SNAP, NA_LOCAL_SNAP, ID_ORG_CATALOG_ITEM_ADOPT, SN_ADOPT_VER,
                    ID_CATALOG_PRICE, SN_PRICE_VER, SD_PRICE_TYPE, PRICE_UNIT, AMT_TOTAL, CD_CCY,
                    JSON_ITEM_ATTR_SNAP, HASH_ITEM_ATTR, DT_ITEM_ATTR_RSLVD,
                    JSON_STD_MAP_SNAP
                ) values (
                    :id, 0, :tenantId, :residentId, :encounterId, :requestNo, :requestKind,
                    'DRAFT', 'ORDER', :priorityCode, :catalogItemId, null,
                    :organizationId, :departmentId, :requestingOrganizationId, :requestingDepartmentId, :businessDate, :authoredAt,
                    :actorId, :reason, null, null, null,
                    :itemCode, :itemName, :unitCode,
                    :localCode, :localName, :adoptionId, :adoptionRevision,
                    :priceId, :priceRevision, :priceType, :unitPrice, :totalAmount, :currencyCode,
                    :attributeSnapshot, :attributeHash, :attributeResolvedAt, :mappingSnapshot
                )
                """, values);
        if ("MEDICATION".equals(input.orderCategory())) insertMedication(requestId, input, resolved, businessDate);
        if ("SERVICE".equals(input.orderCategory())) insertService(requestId, input, resolved);
        return requestId;
    }

    public RequestDetails details(Long tenantId, Long requestId, String orderCategory) {
        if (!"MEDICATION".equals(orderCategory)) return RequestDetails.EMPTY;
        List<RequestDetails> values = jdbc.query("""
                select ID_MED as medication_id, CD_MED_SNAP as medication_code_snapshot, NA_MED_SNAP as medication_name_snapshot,
                       QTY_DOSE_VAL, DOSE_UNIT, CD_ROUTE as route_code, CD_FREQ as frequency_code, FG_SELF_PRVDD as self_provided,
                       QTY_ORDERED as quantity, QTY_UNIT as quantity_unit, QTY_BASE as base_quantity, BASE_UNIT,
                       PREP_SPEC_SNAP, NA_MFR_SNAP from RHN_EX_MED_REQ where ID_TNT = :tenantId and ID_CARE_REQ = :requestId
                """, new MapSqlParameterSource().addValue("tenantId", tenantId).addValue("requestId", requestId),
                (result, row) -> new RequestDetails(result.getLong(1), result.getString(2), result.getString(3),
                        result.getBigDecimal(4), result.getString(5), result.getString(6), result.getString(7),
                        result.getBoolean(8), result.getBigDecimal(9), result.getString(10),
                        result.getBigDecimal(11), result.getString(12), result.getString(13), result.getString(14)));
        return values.isEmpty() ? RequestDetails.EMPTY : values.getFirst();
    }

    /**
     * 批量读取药品医嘱明细：一次查询取回全部药品请求，缺失明细的请求按单条查询语义映射为
     * {@link RequestDetails#EMPTY}；非药品请求不应传入。
     */
    public Map<Long, RequestDetails> detailsByRequest(Long tenantId, Collection<Long> requestIds) {
        Map<Long, RequestDetails> result = new LinkedHashMap<>();
        if (tenantId == null || requestIds == null || requestIds.isEmpty()) return result;
        List<Long> ids = requestIds.stream().filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return result;
        jdbc.query("""
                select ID_CARE_REQ as request_id, ID_MED as medication_id, CD_MED_SNAP as medication_code_snapshot,
                       NA_MED_SNAP as medication_name_snapshot, QTY_DOSE_VAL, DOSE_UNIT, CD_ROUTE as route_code,
                       CD_FREQ as frequency_code, FG_SELF_PRVDD as self_provided, QTY_ORDERED as quantity,
                       QTY_UNIT as quantity_unit, QTY_BASE as base_quantity, BASE_UNIT, PREP_SPEC_SNAP, NA_MFR_SNAP
                from RHN_EX_MED_REQ where ID_TNT = :tenantId and ID_CARE_REQ in (:requestIds)
                """, new MapSqlParameterSource().addValue("tenantId", tenantId).addValue("requestIds", ids),
                (rs, row) -> new RequestDetailsRow(rs.getLong(1), new RequestDetails(rs.getLong(2), rs.getString(3),
                        rs.getString(4), rs.getBigDecimal(5), rs.getString(6), rs.getString(7), rs.getString(8),
                        rs.getBoolean(9), rs.getBigDecimal(10), rs.getString(11), rs.getBigDecimal(12),
                        rs.getString(13), rs.getString(14), rs.getString(15))))
                .forEach(row -> result.putIfAbsent(row.requestId(), row.details()));
        ids.forEach(id -> result.putIfAbsent(id, RequestDetails.EMPTY));
        return result;
    }

    public Map<Long, ServiceDetails> serviceDetailsByRequest(Long tenantId, Collection<Long> requestIds) {
        Map<Long, ServiceDetails> result = new LinkedHashMap<>();
        if (tenantId == null || requestIds == null || requestIds.isEmpty()) return result;
        List<Long> ids = requestIds.stream().filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return result;
        jdbc.query("""
                select ID_CARE_REQ as request_id, SD_SVC_TYPE_SNAP as service_type_snapshot,
                       SD_SPEC_TYPE_SNAP as specimen_type_snapshot, SD_EXAM_TYPE_SNAP as examination_type_snapshot,
                       QTY_ORDERED as quantity
                from RHN_EX_SVC_REQ where ID_TNT = :tenantId and ID_CARE_REQ in (:requestIds)
                """, new MapSqlParameterSource().addValue("tenantId", tenantId).addValue("requestIds", ids),
                (rs, row) -> new ServiceDetailsRow(rs.getLong(1), new ServiceDetails(
                        rs.getString(2), rs.getString(3), rs.getString(4), rs.getBigDecimal(5))))
                .forEach(row -> result.putIfAbsent(row.requestId(), row.details()));
        return result;
    }

    public ServiceDetails serviceDetails(Long tenantId, Long requestId) {
        List<ServiceDetails> values = jdbc.query("""
                select SD_SVC_TYPE_SNAP as service_type_snapshot, SD_SPEC_TYPE_SNAP as specimen_type_snapshot, SD_EXAM_TYPE_SNAP as examination_type_snapshot, QTY_ORDERED as quantity from RHN_EX_SVC_REQ where ID_TNT = :tenantId and ID_CARE_REQ = :requestId
                """, new MapSqlParameterSource().addValue("tenantId", tenantId).addValue("requestId", requestId),
                (result, row) -> new ServiceDetails(result.getString(1), result.getString(2),
                        result.getString(3), result.getBigDecimal(4)));
        if (values.isEmpty()) {
            throw conflict("INPATIENT_SERVICE_REQUEST_MISSING", "住院诊疗医嘱明细不存在");
        }
        return values.getFirst();
    }

    public void deleteDraftFacts(Long tenantId, Long requestId) {
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("tenantId", tenantId)
                .addValue("requestId", requestId);
        jdbc.update("delete from RHN_EX_MED_REQ where ID_TNT = :tenantId and ID_CARE_REQ = :requestId", params);
        jdbc.update("delete from RHN_EX_SVC_REQ where ID_TNT = :tenantId and ID_CARE_REQ = :requestId", params);
        jdbc.update("delete from RHN_EX_CARE_REQ where ID_TNT = :tenantId and ID_CARE_REQ = :requestId", params);
    }

    private ResolvedItem resolve(CreateFact input, LocalDate businessDate) {
        if ("NURSING".equals(input.orderCategory()) && input.catalogItemId() == null) {
            String name = Strings.trimToNull(input.itemName());
            if (name == null) throw badRequest("INPATIENT_NURSING_NAME_REQUIRED", "护理医嘱名称不能为空");
            String code = Strings.trimToNull(input.itemCode());
            return new ResolvedItem(null, null, code == null ? "NURSING" : code, name, "次",
                    null, null, null, null, null, null, null, null, null, null,
                    "{}", EMPTY_JSON_HASH, Instant.now(), "[]", null, null, null, null, null);
        }
        if (input.catalogItemId() == null) {
            throw badRequest("INPATIENT_CATALOG_ITEM_REQUIRED", "药品或诊疗项目不能为空");
        }
        CatalogOperationalSnapshot catalog = catalogDirectory.resolve(input.tenantId(), input.catalogItemId(),
                input.organizationId(), null, "SALE", businessDate);
        var item = catalog.item();
        if (!"ACTIVE".equals(item.status()) || item.validFrom().isAfter(businessDate)
                || item.validTo() != null && item.validTo().isBefore(businessDate) || !item.orderable()) {
            throw conflict("INPATIENT_CATALOG_ITEM_UNAVAILABLE", "所选项目当前不可开立");
        }
        if (catalog.adoption() == null || !catalog.adoption().orderable()) {
            throw conflict("INPATIENT_CATALOG_NOT_ADOPTED", "当前机构尚未开放所选项目");
        }
        MedicationSnapshot medication = catalog.medication();
        if ("MEDICATION".equals(input.orderCategory())) {
            if (!"MED_PRODUCT".equals(item.itemType()) || medication == null || !"ACTIVE".equals(medication.status())) {
                throw badRequest("INPATIENT_MEDICATION_INVALID", "住院药品医嘱必须选择有效药品产品");
            }
        } else if (!"SERVICE".equals(item.itemType())) {
            throw badRequest("INPATIENT_SERVICE_INVALID", "诊疗或护理医嘱只能选择有效诊疗项目");
        }
        String subjectType = medication == null ? "CATALOG_ITEM" : "MEDICATION";
        Long targetId = medication == null ? item.id() : medication.id();
        var contexts = new ItemAttributeSnapshotDirectory.AttributeContexts(
                new ItemAttributeSnapshotDirectory.AttributeScope(input.organizationId(), input.departmentId()),
                new ItemAttributeSnapshotDirectory.AttributeScope(input.organizationId(), input.departmentId()),
                medication == null ? null
                        : new ItemAttributeSnapshotDirectory.AttributeScope(input.organizationId(), input.departmentId()),
                null);
        var attributes = attributeDirectory.resolveSnapshot(subjectType, targetId, businessDate, contexts);
        var mappings = mappingDirectory.resolve(input.tenantId(), subjectType, targetId,
                medication == null ? "INSURANCE" : null, businessDate);
        var adoption = catalog.adoption();
        var price = catalog.price();
        return new ResolvedItem(item.id(), medication == null ? null : medication.id(), item.code(), item.name(),
                defaultText(item.unitCode(), medication == null ? "次" : defaultText(medication.preparationUnit(), "次")),
                adoption.localCode(), adoption.localName(), adoption.id(), adoption.revision(),
                adoption.defaultDepartmentId(),
                price == null ? null : price.id(), price == null ? null : price.revision(),
                price == null ? null : price.sdPriceType(), price == null ? null : price.price(),
                price == null ? null : price.currencyCode(),
                jsonCodec.write(attributes.jsonItemAttrSnapshot()), attributes.hashItemAttrSnapshot(),
                attributes.resolvedAt(), jsonCodec.write(mappings), medication,
                item.serviceType(), item.specimenType(), item.examinationType(), item.manufacturerName());
    }

    private void insertMedication(Long requestId, CreateFact input, ResolvedItem resolved, LocalDate businessDate) {
        MedicationSnapshot medication = resolved.medication();
        BigDecimal dose = input.dosageAmount() == null ? medication.defaultDose() : input.dosageAmount();
        String doseUnit = Strings.trimToNull(input.dosageUnit()) == null ? medication.defaultDoseUnit() : Strings.trimToNull(input.dosageUnit());
        if ((dose == null) != (doseUnit == null)) {
            throw badRequest("INPATIENT_MEDICATION_DOSE_INVALID", "单次剂量与剂量单位必须同时填写");
        }
        String route = normalize(input.routeCode() == null ? medication.defaultRoute() : input.routeCode());
        var routeSnapshot = routeDirectory.requireActive(input.tenantId(), route, "INPATIENT", businessDate);
        route = routeSnapshot.code();
        String frequency = normalize(input.frequencyCode() == null ? medication.defaultFrequency() : input.frequencyCode());
        var frequencySnapshot = frequency == null ? null : frequencies.requireActive(input.tenantId(), frequency,
                input.organizationId(), input.departmentId(), "INPATIENT", "MEDICATION", businessDate);
        if (frequencySnapshot != null) frequency = frequencySnapshot.code();
        MapSqlParameterSource values = new MapSqlParameterSource()
                .addValue("frequencyId", frequencySnapshot == null ? null : frequencySnapshot.id())
                .addValue("frequencyName", frequencySnapshot == null ? null : frequencySnapshot.name())
                .addValue("frequencySnapshot", frequencySnapshot == null ? null : jsonCodec.write(frequencySnapshot))
                .addValue("requestId", requestId).addValue("tenantId", input.tenantId())
                .addValue("medicationId", medication.id()).addValue("dose", dose).addValue("doseUnit", doseUnit)
                .addValue("routeId", routeSnapshot.id()).addValue("route", route)
                .addValue("routeName", routeSnapshot.name()).addValue("routeExecutionType", routeSnapshot.executionType())
                .addValue("frequency", frequency).addValue("unit", resolved.unitCode())
                .addValue("substitutionAllowed", Boolean.FALSE, Types.BOOLEAN)
                .addValue("selfProvided", Boolean.TRUE.equals(input.selfProvided()), Types.BOOLEAN)
                .addValue("instruction", Strings.trimToNull(input.instructions())).addValue("medicationCode", medication.code())
                .addValue("medicationName", medication.name()).addValue("medicationType", medication.medicationType())
                .addValue("doseForm", medication.doseForm()).addValue("spec", medication.preparationSpec())
                .addValue("preparationUnit", medication.preparationUnit())
                .addValue("skinTest", medication.skinTestRequired()).addValue("antimicrobial", medication.antimicrobial())
                .addValue("antimicrobialLevel", medication.antimicrobialLevel())
                .addValue("manufacturerName", Strings.trimToNull(resolved.manufacturerName()))
                .addValue("snapshot", jsonCodec.write(semantics.freeze(input.tenantId(), medication,
                        resolved.catalogItemId(), routeSnapshot, frequencySnapshot, dose, doseUnit, null, null, businessDate)));
        jdbc.update("""
                insert into RHN_EX_MED_REQ (
                    ID_CARE_REQ, ID_TNT, ID_MED, QTY_DOSE_VAL, DOSE_UNIT,
                    ID_CONCEPT_ROUTE, CD_ROUTE, NA_ROUTE_SNAP, SD_ROUTE_EXEC_TYPE_SNAP, SD_ROUTE_RSLN_STATUS,
                    CD_FREQ, ID_ORDER_FREQ, NA_FREQ_SNAP, FREQ_RULE_SNAP,
                    QTY_ORDERED, QTY_UNIT, QTY_BASE, BASE_UNIT, PACKAGE_FACTOR_SNAP,
                    FG_SUBSTN, FG_SELF_PRVDD, DES_MED_INSTR,
                    CD_MED_SNAP, NA_MED_SNAP, SD_MED_TYPE_SNAP,
                    DOSE_FORM_SNAP, PREP_SPEC_SNAP, PREP_UNIT_SNAP,
                    FG_SKIN_TEST_RQD_SNAP, FG_ANTIMIC_SNAP, SD_ANTIMIC_LEVEL_SNAP,
                    MED_SNAP, NA_MFR_SNAP
                ) values (
                    :requestId, :tenantId, :medicationId, :dose, :doseUnit,
                    :routeId, :route, :routeName, :routeExecutionType, 'RESOLVED', :frequency, :frequencyId, :frequencyName, :frequencySnapshot,
                    1, :unit, 1, :unit, 1, :substitutionAllowed, :selfProvided, :instruction,
                    :medicationCode, :medicationName, :medicationType,
                    :doseForm, :spec, :preparationUnit, :skinTest, :antimicrobial,
                    :antimicrobialLevel, :snapshot, :manufacturerName
                )
                """, values);
    }

    private void insertService(Long requestId, CreateFact input, ResolvedItem resolved) {
        BigDecimal quantity = input.quantity() == null ? BigDecimal.ONE : input.quantity();
        jdbc.update("""
                insert into RHN_EX_SVC_REQ (
                    ID_CARE_REQ, ID_TNT, SD_SVC_TYPE_SNAP, SD_SPEC_TYPE_SNAP,
                    SD_EXAM_TYPE_SNAP, QTY_ORDERED, DES_CLIN_DESCR
                ) values (
                    :requestId, :tenantId, :serviceType, :specimenType, :examinationType, :quantity, :description
                )
                """, new MapSqlParameterSource().addValue("requestId", requestId)
                .addValue("tenantId", input.tenantId()).addValue("serviceType", resolved.serviceType())
                .addValue("specimenType", resolved.specimenType()).addValue("examinationType", resolved.examinationType())
                .addValue("quantity", quantity)
                .addValue("description", Strings.trimToNull(input.instructions())));
    }

    private static String nextRequestNo() {
        String id = Long.toString(GlobalIds.next());
        return "IP" + BusinessTime.today().format(DateTimeFormatter.BASIC_ISO_DATE)
                + id.substring(Math.max(0, id.length() - 8));
    }

    private static String normalize(String value) {
        String trimmed = Strings.trimToNull(value);
        return trimmed == null ? null : trimmed.toUpperCase(Locale.ROOT);
    }

    private static String defaultText(String value, String fallback) {
        String trimmed = Strings.trimToNull(value);
        return trimmed == null ? fallback : trimmed;
    }

    public record CreateFact(Long tenantId, Long episodeId, Long encounterId, Long residentId,
                             Long organizationId, Long departmentId, String orderCategory,
                             Long catalogItemId, String itemCode, String itemName,
                             BigDecimal dosageAmount, String dosageUnit, String routeCode,
                             String frequencyCode, String instructions, Long actorId,
                             String priorityCode, Boolean selfProvided, BigDecimal quantity) {
        public CreateFact(Long tenantId, Long episodeId, Long encounterId, Long residentId,
                          Long organizationId, Long departmentId, String orderCategory,
                          Long catalogItemId, String itemCode, String itemName,
                          BigDecimal dosageAmount, String dosageUnit, String routeCode,
                          String frequencyCode, String instructions, Long actorId) {
            this(tenantId, episodeId, encounterId, residentId, organizationId, departmentId, orderCategory,
                    catalogItemId, itemCode, itemName, dosageAmount, dosageUnit, routeCode, frequencyCode,
                    instructions, actorId, "ROUTINE", Boolean.FALSE, null);
        }
    }

    public record RequestDetails(Long medicationId, String medicationCode, String medicationName,
                                 BigDecimal dosageAmount, String dosageUnit,
                                 String routeCode, String frequencyCode, boolean selfProvided,
                                 BigDecimal quantity, String quantityUnit,
                                 BigDecimal baseQuantity, String baseUnit,
                                 String spec, String manufacturerName) {
        public static final RequestDetails EMPTY = new RequestDetails(
                null, null, null, null, null, null, null, false, null, null, null, null, null, null);
    }

    public record ServiceDetails(String serviceType, String specimenType, String examinationType,
                                 BigDecimal quantity) {
    }

    private record RequestDetailsRow(Long requestId, RequestDetails details) {
    }

    private record ServiceDetailsRow(Long requestId, ServiceDetails details) {
    }

    private record ResolvedItem(Long catalogItemId, Long medicationId, String itemCode, String itemName,
                                String unitCode, String localCode, String localName, Long adoptionId,
                                Long adoptionRevision, Long defaultDepartmentId,
                                Long priceId, Long priceRevision, String priceType,
                                BigDecimal unitPrice, String currencyCode, String attributeSnapshot, String attributeHash,
                                Instant attributeResolvedAt, String mappingSnapshot, MedicationSnapshot medication,
                                String serviceType, String specimenType, String examinationType,
                                String manufacturerName) {
    }
}
