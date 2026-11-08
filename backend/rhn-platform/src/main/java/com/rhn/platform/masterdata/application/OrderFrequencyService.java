package com.rhn.platform.masterdata.application;

import com.rhn.shared.time.BusinessTime;
import com.rhn.platform.masterdata.api.OrderFrequencyCommands.*;
import com.rhn.platform.masterdata.api.OrderFrequencyDirectory;
import com.rhn.platform.masterdata.api.ClinicalFrequencySchedule;
import com.rhn.platform.masterdata.api.ClinicalMedicationStandards;
import com.rhn.platform.masterdata.api.OrderFrequencyViews.*;
import com.rhn.platform.masterdata.domain.OrderFrequency;
import com.rhn.platform.masterdata.domain.OrderFrequencyConfiguration;
import com.rhn.platform.masterdata.infrastructure.MedicationRepository;
import com.rhn.platform.masterdata.infrastructure.OrderFrequencyConfigurationRepository;
import com.rhn.platform.masterdata.infrastructure.OrderFrequencyRepository;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.text.Strings;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.*;
import java.util.*;

import static com.rhn.shared.api.BusinessErrors.*;

@Service
public class OrderFrequencyService implements OrderFrequencyDirectory {
    private final OrderFrequencyRepository frequencies;
    private final OrderFrequencyConfigurationRepository configurations;
    private final MedicationRepository medications;
    private final OrganizationDirectory organizations;
    private final ExecutionContextProvider contextProvider;
    private final MedicationSemanticsService semantics;

    public OrderFrequencyService(OrderFrequencyRepository frequencies,
            OrderFrequencyConfigurationRepository configurations, MedicationRepository medications,
            OrganizationDirectory organizations, ExecutionContextProvider contextProvider, MedicationSemanticsService semantics) {
        this.semantics = semantics;
        this.frequencies = frequencies; this.configurations = configurations; this.medications = medications;
        this.organizations = organizations; this.contextProvider = contextProvider;
    }

    @Transactional(readOnly = true)
    public List<FrequencyView> list(String query, String status) {
        Long tenantId = current().tenantId(); String q = Strings.trimToNull(query);
        return frequencies.findByTenantIdOrderBySortOrderAscNameAsc(tenantId).stream()
                .filter(v -> Strings.trimToNull(status) == null || status.equals(v.status()))
                .filter(v -> q == null || matches(q, v.code(), v.name(), v.shortName(), v.description()))
                .map(v -> view(v, configurations.findByTenantIdAndFrequencyIdOrderByDepartmentIdDescValidFromDesc(tenantId, v.id())))
                .toList();
    }

    @Transactional
    public FrequencyView create(FrequencyCommand command) {
        ExecutionContext context = current(); validateCommand(command);
        String code = command.code().trim().toUpperCase(Locale.ROOT);
        if (frequencies.existsByTenantIdAndCodeIgnoreCase(context.tenantId(), code)) throw conflict("ORDER_FREQUENCY_CODE_DUPLICATE", "当前租户已存在相同频次编码");
        OrderFrequency value = new OrderFrequency(context.tenantId(), context.subjectId(), code,
                command.name(), command.shortName(), command.description(), upper(command.ruleType()),
                command.frequencyCount(), command.periodValue(), upper(command.periodUnit()),
                upper(command.anchorType()), normalizeTimes(command.defaultExecutionTimes()),
                command.outpatientApplicable(), command.inpatientApplicable(), command.emergencyApplicable(),
                command.medicationApplicable(), command.treatmentApplicable(), command.nursingApplicable(),
                command.automaticTaskGeneration(), command.sortOrder(), upper(command.status()),
                command.validFrom(), command.validTo());
        frequencies.save(value);
        capture(value);
        return view(value, List.of());
    }

    @Transactional
    public FrequencyView update(Long id, long expectedRevision, FrequencyCommand command) {
        ExecutionContext context = current(); validateCommand(command);
        OrderFrequency value = require(context.tenantId(), id);
        if (value.revision() != expectedRevision) throw conflict("ORDER_FREQUENCY_REVISION_STALE", "医嘱频次已被其他用户修改，请刷新后重试");
        if (!value.code().equalsIgnoreCase(command.code().trim())) throw badRequest("ORDER_FREQUENCY_CODE_IMMUTABLE", "频次编码创建后不允许修改");
        if ("INACTIVE".equals(upper(command.status())) && "ACTIVE".equals(value.status())
                && medications.findByTenantIdOrderByName(context.tenantId()).stream().anyMatch(m -> value.id().equals(m.defaultFrequencyId()) && "ACTIVE".equals(m.status()))) {
            throw conflict("ORDER_FREQUENCY_IN_USE", "该频次仍被有效药品默认频次引用，不能停用");
        }
        capture(value);
        value.update(expectedRevision, context.subjectId(), command.name(), command.shortName(),
                command.description(), upper(command.ruleType()), command.frequencyCount(), command.periodValue(),
                upper(command.periodUnit()), upper(command.anchorType()), normalizeTimes(command.defaultExecutionTimes()),
                command.outpatientApplicable(), command.inpatientApplicable(), command.emergencyApplicable(),
                command.medicationApplicable(), command.treatmentApplicable(), command.nursingApplicable(),
                command.automaticTaskGeneration(), command.sortOrder(), upper(command.status()), command.validFrom(), command.validTo());
        capture(value);
        return view(frequencies.save(value), configurations.findByTenantIdAndFrequencyIdOrderByDepartmentIdDescValidFromDesc(context.tenantId(), id));
    }

    @Transactional
    public FrequencyView createConfiguration(Long frequencyId, ConfigurationCommand command) {
        ExecutionContext context = current(); OrderFrequency frequency = require(context.tenantId(), frequencyId);
        validateConfiguration(context.tenantId(), frequency, null, command);
        OrderFrequencyConfiguration value = configurations.save(new OrderFrequencyConfiguration(
                context.tenantId(), context.subjectId(), command.organizationId(), command.departmentId(),
                frequencyId, command.localCode(), command.localName(), normalizeTimes(command.executionTimes()),
                upper(command.firstDayPolicy()), command.enabled(), upper(command.status()), command.validFrom(), command.validTo()));
        captureConfiguration(value);
        return view(frequency, configurations.findByTenantIdAndFrequencyIdOrderByDepartmentIdDescValidFromDesc(context.tenantId(), frequencyId));
    }

    @Transactional
    public FrequencyView updateConfiguration(Long frequencyId, Long configurationId, long expectedRevision,
            ConfigurationCommand command) {
        ExecutionContext context = current(); OrderFrequency frequency = require(context.tenantId(), frequencyId);
        OrderFrequencyConfiguration value = configurations.findByIdAndTenantId(configurationId, context.tenantId())
                .filter(v -> frequencyId.equals(v.frequencyId()))
                .orElseThrow(() -> notFound("ORDER_FREQUENCY_CONFIG_NOT_FOUND", "未找到频次执行配置"));
        if (value.revision() != expectedRevision) throw conflict("ORDER_FREQUENCY_CONFIG_REVISION_STALE", "频次执行配置已被其他用户修改，请刷新后重试");
        if (!Objects.equals(value.organizationId(), command.organizationId()) || !Objects.equals(value.departmentId(), command.departmentId())) {
            throw badRequest("ORDER_FREQUENCY_CONFIG_SCOPE_IMMUTABLE", "配置范围创建后不允许修改");
        }
        validateConfiguration(context.tenantId(), frequency, configurationId, command);
        captureConfiguration(value);
        value.update(expectedRevision, context.subjectId(), command.localCode(), command.localName(),
                normalizeTimes(command.executionTimes()), upper(command.firstDayPolicy()), command.enabled(),
                upper(command.status()), command.validFrom(), command.validTo());
        configurations.save(value);
        captureConfiguration(value);
        return view(frequency, configurations.findByTenantIdAndFrequencyIdOrderByDepartmentIdDescValidFromDesc(context.tenantId(), frequencyId));
    }

    @Transactional(readOnly = true)
    public SchedulePreview preview(String code, Long organizationId, Long departmentId,
            LocalDateTime start, int occurrences) {
        ExecutionContext context = current(); LocalDateTime anchor = start == null ? BusinessTime.nowLocal() : start;
        FrequencySnapshot frequency = requireActive(context.tenantId(), code, organizationId, departmentId,
                "OUTPATIENT", "MEDICATION", anchor.toLocalDate());
        return schedule(frequency,anchor,occurrences,"SAVED_CONFIGURATION");
    }

    public SchedulePreview previewDefinition(FrequencyCommand command, LocalDateTime start, int occurrences) {
        requireManager(); validateCommand(command);
        return schedule(commandSnapshot(command),start==null?BusinessTime.nowLocal():start,occurrences,"UNSAVED_DEFINITION");
    }

    @Transactional(readOnly=true)
    public SchedulePreview previewConfiguration(Long frequencyId,long expectedRevision,ConfigurationCommand command,LocalDateTime start,int occurrences) {
        var context=requireManager(); var frequency=require(context.tenantId(),frequencyId);
        if(frequency.revision()!=expectedRevision) throw conflict("ORDER_FREQUENCY_REVISION_STALE","频次主档已变化，请刷新后重新预演");
        organizations.requireOrganization(context.tenantId(),command.organizationId());
        if(command.departmentId()!=null) organizations.requireDepartment(context.tenantId(),command.organizationId(),command.departmentId());
        validateConfigurationFields(frequency,command);
        var at=start==null?BusinessTime.nowLocal():start;
        if(!frequency.effective(at.toLocalDate()) || !command.enabled() || !"ACTIVE".equals(upper(command.status()))
                || at.toLocalDate().isBefore(command.validFrom()) || command.validTo()!=null && at.toLocalDate().isAfter(command.validTo()))
            throw badRequest("ORDER_FREQUENCY_PREVIEW_INACTIVE","主档或当前未保存配置在预演日期未启用，请核对状态与有效期");
        var base=snapshot(frequency,null);
        var draft=new FrequencySnapshot(base.id(),base.revision(),base.code(),Strings.trimToNull(command.localName())==null?base.name():command.localName(),base.shortName(),base.description(),base.ruleType(),base.frequencyCount(),base.periodValue(),base.periodUnit(),base.anchorType(),
                Strings.trimToNull(command.executionTimes())==null?base.executionTimes():splitTimes(normalizeTimes(command.executionTimes())),upper(command.firstDayPolicy()),base.automaticTaskGeneration());
        return schedule(draft,at,occurrences,"UNSAVED_CONFIGURATION");
    }
    private ExecutionContext requireManager() {var c=current(); if(!c.hasAuthority("MASTER_DATA.MANAGE")) throw forbidden("ORDER_FREQUENCY_FORBIDDEN","需要基础数据管理权限"); return c;}
    private FrequencySnapshot commandSnapshot(FrequencyCommand c) {
        return new FrequencySnapshot(null,0,c.code(),c.name(),c.shortName(),c.description(),upper(c.ruleType()),c.frequencyCount(),c.periodValue(),upper(c.periodUnit()),upper(c.anchorType()),splitTimes(normalizeTimes(c.defaultExecutionTimes())),"REMAINING_SLOTS",c.automaticTaskGeneration());
    }
    private SchedulePreview schedule(FrequencySnapshot frequency,LocalDateTime start,int count,String source) {
        if(count<1 || count>30) throw badRequest("ORDER_FREQUENCY_PREVIEW_COUNT","预演数量须为 1 至 30");
        var plan=ClinicalFrequencySchedule.preview(frequency,start,count);
        return new SchedulePreview(frequency.code(),frequency.name(),frequency.ruleType(),plan.capability().explanation()+"；仅模拟本次定义，不创建执行任务或推断后续配置变更。",plan.times(),plan.capability(),ClinicalMedicationStandards.frequency(frequency),source);
    }

    @Override
    @Transactional(readOnly = true)
    public FrequencySnapshot requireActive(Long tenantId, String code, Long organizationId, Long departmentId,
            String scene, String orderType, LocalDate businessDate) {
        if (Strings.trimToNull(code) == null) throw badRequest("ORDER_FREQUENCY_REQUIRED", "医嘱频次不能为空");
        OrderFrequency value = frequencies.findByTenantIdAndCodeIgnoreCase(tenantId, code.trim())
                .orElseThrow(() -> badRequest("ORDER_FREQUENCY_INVALID", "医嘱频次不存在：" + code));
        LocalDate date = businessDate == null ? BusinessTime.today() : businessDate;
        if (!value.effective(date)) throw badRequest("ORDER_FREQUENCY_INACTIVE", "医嘱频次未启用或不在有效期内");
        if (!value.applicable(scene, orderType)) throw badRequest("ORDER_FREQUENCY_NOT_APPLICABLE", "医嘱频次不适用于当前业务场景");
        OrderFrequencyConfiguration config = resolveConfig(tenantId, value.id(), organizationId, departmentId, date);
        if (config != null && !config.enabled()) throw badRequest("ORDER_FREQUENCY_SCOPE_DISABLED", "当前机构或科室未启用该医嘱频次");
        return snapshot(value, config);
    }

    @Override
    @Transactional(readOnly = true)
    public List<FrequencySnapshot> active(Long tenantId, Long organizationId, Long departmentId,
            String scene, String orderType, LocalDate businessDate) {
        LocalDate date = businessDate == null ? BusinessTime.today() : businessDate;
        return frequencies.findByTenantIdOrderBySortOrderAscNameAsc(tenantId).stream()
                .filter(v -> v.effective(date) && v.applicable(scene, orderType))
                .map(v -> enabledSnapshot(v, resolveConfig(tenantId, v.id(), organizationId, departmentId, date)))
                .filter(Objects::nonNull).toList();
    }

    private void capture(OrderFrequency value) {
        semantics.captureDefinition("FREQUENCY_DEFINITION", value.id().toString(), view(value, List.of()),
                "revision", "code", "name", "shortName", "description", "sortOrder", "configurations", "standard", "scheduleCapability");
    }

    private void captureConfiguration(OrderFrequencyConfiguration value) {
        semantics.captureDefinition("FREQUENCY_CONFIGURATION", value.id().toString(), configurationView(value),
                "revision", "localCode", "localName");
    }

    private void validateCommand(FrequencyCommand command) {
        if(command==null || Strings.trimToNull(command.code())==null || Strings.trimToNull(command.name())==null) throw badRequest("ORDER_FREQUENCY_REQUIRED","请填写频次编码、名称与定义");
        if(command.frequencyCount()!=null && command.frequencyCount()<=0 || command.periodValue()!=null && command.periodValue().signum()<=0)
            throw badRequest("ORDER_FREQUENCY_PERIOD_VALUE_INVALID","周期次数和周期值必须大于零");
        if(command.periodValue()!=null) {
            var period=command.periodValue().stripTrailingZeros();
            if(period.scale()>3 || period.precision()-period.scale()>9) throw badRequest("ORDER_FREQUENCY_PERIOD_PRECISION","周期值最多 9 位整数、3 位小数，不能在保存时隐式舍入");
        }
        if("FIXED_INTERVAL".equals(upper(command.ruleType())) && !Integer.valueOf(1).equals(command.frequencyCount()))
            throw badRequest("ORDER_FREQUENCY_INTERVAL_COUNT","固定间隔表示每间隔执行一次，次数必须为 1");
        List<String> times = splitTimes(normalizeTimes(command.defaultExecutionTimes()));
        String ruleType = upper(command.ruleType()); String anchorType = upper(command.anchorType());
        String periodUnit = upper(command.periodUnit()); String status = upper(command.status());
        if (!Set.of("ONCE", "TIMES_PER_PERIOD", "FIXED_INTERVAL", "CALENDAR", "PRN", "CONTINUOUS").contains(ruleType))
            throw badRequest("ORDER_FREQUENCY_RULE_TYPE_INVALID", "不支持的频次规则类型");
        if (!Set.of("ORDER_START", "STANDARD_TIME", "CALENDAR", "EVENT").contains(anchorType))
            throw badRequest("ORDER_FREQUENCY_ANCHOR_TYPE_INVALID", "不支持的频次锚点类型");
        if (periodUnit != null && !Set.of("MIN", "H", "D", "WK", "MO").contains(periodUnit))
            throw badRequest("ORDER_FREQUENCY_PERIOD_UNIT_INVALID", "不支持的频次周期单位");
        if (!Set.of("ACTIVE", "INACTIVE").contains(status))
            throw badRequest("ORDER_FREQUENCY_STATUS_INVALID", "频次状态不正确");
        if (command.validFrom() == null || command.validTo() != null && command.validTo().isBefore(command.validFrom()))
            throw badRequest("ORDER_FREQUENCY_PERIOD_INVALID", "频次生效日期不能为空，且失效日期不能早于生效日期");
        if (Set.of("TIMES_PER_PERIOD", "FIXED_INTERVAL").contains(ruleType)
                && (command.frequencyCount() == null || command.periodValue() == null || periodUnit == null))
            throw badRequest("ORDER_FREQUENCY_PERIOD_REQUIRED", "周期频次必须配置次数、周期值和周期单位");
        if ("STANDARD_TIME".equals(anchorType) && times.isEmpty())
            throw badRequest("ORDER_FREQUENCY_EXECUTION_TIMES_REQUIRED", "标准时点频次必须配置默认执行时间");
        if ("TIMES_PER_PERIOD".equals(ruleType) && command.frequencyCount() != null
                && times.size() != command.frequencyCount())
            throw badRequest("ORDER_FREQUENCY_EXECUTION_TIME_COUNT_INVALID", "默认执行时间数量必须与周期执行次数一致");
        if ("FIXED_INTERVAL".equals(ruleType) && command.periodValue() != null) {
            try { command.periodValue().setScale(0, RoundingMode.UNNECESSARY).longValueExact(); }
            catch (ArithmeticException exception) { throw badRequest("ORDER_FREQUENCY_PERIOD_VALUE_INVALID", "固定间隔的周期值必须为整数"); }
        }
        if (!command.outpatientApplicable() && !command.inpatientApplicable() && !command.emergencyApplicable()) throw badRequest("ORDER_FREQUENCY_SCENE_REQUIRED", "频次至少适用于一个医疗场景");
        if (!command.medicationApplicable() && !command.treatmentApplicable() && !command.nursingApplicable()) throw badRequest("ORDER_FREQUENCY_ORDER_TYPE_REQUIRED", "频次至少适用于一种医嘱类型");
        if (!com.rhn.platform.masterdata.api.ClinicalMedicationStandards.commonCodeConsistent(new FrequencySnapshot(
                1L, 0, command.code(), command.name(), command.shortName(), command.description(), ruleType,
                command.frequencyCount(), command.periodValue(), periodUnit, anchorType, times, null, command.automaticTaskGeneration())))
            throw badRequest("ORDER_FREQUENCY_STANDARD_CONFLICT", "常用标准频次编码与结构化含义不一致，请使用正确的次数和周期，或建立独立本地编码");
    }
    private void validateConfiguration(Long tenantId, OrderFrequency frequency, Long currentId, ConfigurationCommand command) {
        organizations.requireOrganization(tenantId, command.organizationId());
        if (command.departmentId() != null) organizations.requireDepartment(tenantId, command.organizationId(), command.departmentId());
        validateConfigurationFields(frequency,command);
        String scope = OrderFrequencyConfiguration.scopeKey(command.organizationId(), command.departmentId());
        boolean overlap = configurations.findByTenantIdAndFrequencyIdOrderByDepartmentIdDescValidFromDesc(tenantId, frequency.id()).stream()
                .filter(v -> !Objects.equals(v.id(), currentId) && scope.equals(v.scopeKey()))
                .anyMatch(v -> overlaps(v.validFrom(), v.validTo(), command.validFrom(), command.validTo()));
        if (overlap) throw conflict("ORDER_FREQUENCY_CONFIG_PERIOD_OVERLAP", "相同范围的频次配置有效期不能重叠");
    }
    private void validateConfigurationFields(OrderFrequency frequency, ConfigurationCommand command) {
        if(!Set.of("ACTIVE","INACTIVE").contains(Objects.toString(upper(command.status()),""))) throw badRequest("ORDER_FREQUENCY_CONFIG_STATUS","配置状态不正确");
        if(!Set.of("REMAINING_SLOTS","FULL_SCHEDULE","FROM_ORDER_TIME").contains(Objects.toString(upper(command.firstDayPolicy()),""))) throw badRequest("ORDER_FREQUENCY_CONFIG_POLICY","首日策略不正确");
        if (command.validFrom() == null || command.validTo() != null && command.validTo().isBefore(command.validFrom())) throw badRequest("ORDER_FREQUENCY_CONFIG_PERIOD_INVALID", "配置生效日期不能为空，且失效日期不能早于生效日期");
        String times = normalizeTimes(command.executionTimes());
        String effectiveTimes = Strings.trimToNull(times) == null ? frequency.defaultExecutionTimes() : times;
        if ("STANDARD_TIME".equals(frequency.anchorType()) && Strings.trimToNull(effectiveTimes) == null) throw badRequest("ORDER_FREQUENCY_EXECUTION_TIMES_REQUIRED", "标准时点频次必须配置执行时间");
        if ("TIMES_PER_PERIOD".equals(frequency.ruleType()) && frequency.frequencyCount() != null
                && splitTimes(effectiveTimes).size() != frequency.frequencyCount()) throw badRequest("ORDER_FREQUENCY_EXECUTION_TIME_COUNT_INVALID", "执行时间数量必须与周期执行次数一致");
    }
    private OrderFrequencyConfiguration resolveConfig(Long tenantId, Long frequencyId, Long organizationId,
            Long departmentId, LocalDate date) {
        if (organizationId == null) return null;
        List<OrderFrequencyConfiguration> values = configurations.findByTenantIdAndFrequencyIdOrderByDepartmentIdDescValidFromDesc(tenantId, frequencyId);
        if (departmentId != null) {
            Optional<OrderFrequencyConfiguration> department = values.stream().filter(v -> Objects.equals(organizationId, v.organizationId()) && Objects.equals(departmentId, v.departmentId()) && v.effective(date)).findFirst();
            if (department.isPresent()) return department.get();
        }
        return values.stream().filter(v -> v.departmentId() == null && Objects.equals(organizationId, v.organizationId()) && v.effective(date)).findFirst().orElse(null);
    }
    private FrequencySnapshot snapshot(OrderFrequency value, OrderFrequencyConfiguration config) {
        return new FrequencySnapshot(value.id(), value.revision(), value.code(),
                config != null && Strings.trimToNull(config.localName()) != null ? config.localName() : value.name(),
                value.shortName(), value.description(), value.ruleType(), value.frequencyCount(),
                value.periodValue(), value.periodUnit(), value.anchorType(), splitTimes(config != null && Strings.trimToNull(config.executionTimes()) != null ? config.executionTimes() : value.defaultExecutionTimes()),
                config == null ? "REMAINING_SLOTS" : config.firstDayPolicy(), value.automaticTaskGeneration());
    }
    private FrequencySnapshot enabledSnapshot(OrderFrequency value, OrderFrequencyConfiguration config) {
        return config != null && !config.enabled() ? null : snapshot(value, config);
    }
    private FrequencyView view(OrderFrequency value, List<OrderFrequencyConfiguration> configs) {
        return new FrequencyView(value.id(), value.revision(), value.code(), value.name(), value.shortName(),
                value.description(), value.ruleType(), value.frequencyCount(), value.periodValue(), value.periodUnit(),
                value.anchorType(), splitTimes(value.defaultExecutionTimes()), value.outpatientApplicable(),
                value.inpatientApplicable(), value.emergencyApplicable(), value.medicationApplicable(),
                value.treatmentApplicable(), value.nursingApplicable(), value.automaticTaskGeneration(),
                value.sortOrder(), value.status(), value.validFrom(), value.validTo(), configs.stream().map(this::configurationView).toList(), ClinicalMedicationStandards.frequency(snapshot(value,null)), ClinicalFrequencySchedule.capability(snapshot(value,null)));
    }
    private ConfigurationView configurationView(OrderFrequencyConfiguration value) { return new ConfigurationView(
            value.id(), value.revision(), value.organizationId(), value.departmentId(), value.frequencyId(),
            value.localCode(), value.localName(), splitTimes(value.executionTimes()), value.firstDayPolicy(),
            value.enabled(), value.status(), value.validFrom(), value.validTo()); }
    private OrderFrequency require(Long tenantId, Long id) { return frequencies.findByIdAndTenantId(id, tenantId).orElseThrow(() -> notFound("ORDER_FREQUENCY_NOT_FOUND", "未找到医嘱频次")); }
    private ExecutionContext current() { return contextProvider.requireCurrent(); }
    private static String upper(String value) { return Strings.trimToNull(value) == null ? null : value.trim().toUpperCase(Locale.ROOT); }
    private static boolean matches(String query, String... values) { String q = query.toLowerCase(Locale.ROOT); return Arrays.stream(values).filter(Objects::nonNull).anyMatch(v -> v.toLowerCase(Locale.ROOT).contains(q)); }
    private static boolean overlaps(LocalDate aStart, LocalDate aEnd, LocalDate bStart, LocalDate bEnd) { return (aEnd == null || !aEnd.isBefore(bStart)) && (bEnd == null || !bEnd.isBefore(aStart)); }
    private static String normalizeTimes(String value) {
        if (Strings.trimToNull(value) == null) return null;
        List<String> times = splitTimes(value);
        if (times.size() != new LinkedHashSet<>(times).size()) throw badRequest("ORDER_FREQUENCY_EXECUTION_TIME_DUPLICATE", "执行时间不能重复");
        return String.join(",", times);
    }
    private static List<String> splitTimes(String value) {
        if (Strings.trimToNull(value) == null) return List.of();
        return Arrays.stream(value.split("[,，;；\\s]+"))
                .filter(v -> !v.isBlank())
                .map(v -> {
                    try { return LocalTime.parse(v.trim()).toString(); } catch (DateTimeException e) { throw badRequest("ORDER_FREQUENCY_EXECUTION_TIME_INVALID", "执行时间格式应为 HH:mm"); }
                })
                .sorted().toList();
    }
}
