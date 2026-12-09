package com.rhn.inpatient.application;

import com.rhn.inpatient.api.InpatientOrderSheetView;
import com.rhn.inpatient.api.InpatientOrderSheetView.InpatientOrderSheetRow;
import com.rhn.inpatient.api.InpatientOrderViews.OrderView;
import com.rhn.inpatient.api.InpatientOrderViews.TaskView;
import com.rhn.inpatient.api.InpatientViews.EpisodeView;
import com.rhn.inpatient.domain.InpatientOrderEvent;
import com.rhn.inpatient.infrastructure.InpatientOrderEventRepository;
import com.rhn.platform.identityaccess.api.IdentityAccessDirectory;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.shared.api.BusinessException;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.time.BusinessTime;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.Period;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.forbidden;

@Service
public class InpatientOrderSheetService {
    public static final String LONG_TERM = "LONG_TERM";
    public static final String TEMPORARY = "TEMPORARY";
    private final ExecutionContextProvider contexts;
    private final InpatientApplicationService admissions;
    private final InpatientOrderApplicationService orders;
    private final InpatientOrderEventRepository events;
    private final OrganizationDirectory organizations;
    private final IdentityAccessDirectory identities;

    public InpatientOrderSheetService(ExecutionContextProvider contexts, InpatientApplicationService admissions,
                                     InpatientOrderApplicationService orders, InpatientOrderEventRepository events,
                                     OrganizationDirectory organizations, IdentityAccessDirectory identities) {
        this.contexts = contexts;
        this.admissions = admissions;
        this.orders = orders;
        this.events = events;
        this.organizations = organizations;
        this.identities = identities;
    }

    @Transactional(readOnly = true)
    public InpatientOrderSheetView read(Long episodeId, String type) {
        if (!LONG_TERM.equals(type) && !TEMPORARY.equals(type)) {
            throw badRequest("INPATIENT_ORDER_SHEET_TYPE_INVALID", "医嘱单类型无效");
        }
        ExecutionContext context = contexts.requireCurrent();
        if (!context.hasAuthority("INPATIENT.ACCESS") && !context.hasAuthority("ROLE_ADMIN")) {
            throw forbidden("INPATIENT_ORDER_SHEET_ACCESS_DENIED", "当前岗位无权查看住院医嘱单");
        }
        EpisodeView episode = admissions.episode(episodeId);
        List<OrderView> relevant = orders.doctorWorklist(episodeId, "ALL").orders().stream()
                .filter(order -> type.equals(order.durationType()) && order.signedAt() != null)
                .sorted(Comparator.comparing((OrderView order) -> orderTime(order, type)).thenComparing(OrderView::id))
                .toList();
        boolean readOnly = !"ADMITTED".equals(episode.status());
        boolean mayVerify = !readOnly && context.hasAuthority("INPATIENT.NURSING_RECORD")
                && episode.departmentId().equals(context.departmentId());
        Map<Long, InpatientOrderEvent> stopReviews = !LONG_TERM.equals(type) || relevant.isEmpty() ? Map.of()
                : events.findByTenantIdAndRequestIdInAndEventType(context.tenantId(),
                        relevant.stream().map(OrderView::id).toList(), InpatientOrderApplicationService.STOP_VERIFIED_EVENT)
                .stream().collect(Collectors.toMap(InpatientOrderEvent::requestId, Function.identity()));
        Map<Long, String> names = new HashMap<>();
        Function<Long, String> name = id -> id == null ? null
                : names.computeIfAbsent(id, key -> operatorName(context.tenantId(), key));
        List<InpatientOrderSheetRow> rows = new ArrayList<>();
        for (OrderView order : relevant) {
            String text = orderText(order);
            if (LONG_TERM.equals(type)) {
                InpatientOrderEvent review = stopReviews.get(order.id());
                rows.add(new InpatientOrderSheetRow(order.id().toString(), order.id(), order.revision(), text, name.apply(order.signedBy()),
                        order.signedAt(), name.apply(order.verifiedBy()), order.stoppedAt(), name.apply(order.stoppedBy()),
                        review == null ? null : name.apply(review.actorId()), review == null ? null : review.occurredAt(),
                        mayVerify && order.stoppedAt() != null && review == null, null, null, null, null));
            } else if (order.tasks().isEmpty()) {
                rows.add(temporary(order, null, text, name));
            } else {
                order.tasks().forEach(task -> rows.add(temporary(order, task, text, name)));
            }
        }
        return new InpatientOrderSheetView(episodeId, type, readOnly,
                organizations.requireOrganization(context.tenantId(), episode.organizationId()).name(),
                episode.departmentName(), episode.wardName(), episode.bedNo(), episode.residentName(), episode.episodeNo(),
                gender(episode.gender()), age(episode), rows);
    }

    private InpatientOrderSheetRow temporary(OrderView order, TaskView task, String text, Function<Long, String> name) {
        boolean executed = task != null && "EXECUTED".equals(task.status());
        String result = task != null && "SKIPPED".equals(task.status()) ? skipResult(task) : null;
        int occurrence = task == null ? 1 : task.occurrenceNo();
        return new InpatientOrderSheetRow(order.id() + ":" + occurrence, order.id(), order.revision(), text, name.apply(order.signedBy()),
                null, null, null, null, null, null, false, order.authoredAt(), executed ? task.completedAt() : null,
                executed ? name.apply(task.completedBy()) : null, result);
    }

    private static String skipResult(TaskView task) {
        String reason = task.outcomeCode() == null ? "" : switch (task.outcomeCode()) {
            case "PATIENT_REFUSED" -> "患者拒绝";
            case "PATIENT_ABSENT" -> "患者不在病区";
            case "CONTRAINDICATION" -> "存在禁忌";
            case "OTHER" -> "其他";
            default -> task.outcomeCode();
        };
        String detail = String.join(" · ", java.util.stream.Stream.of(reason, task.executionNote())
                .filter(value -> value != null && !value.isBlank()).toList());
        return detail.isBlank() ? "未执行" : "未执行：" + detail;
    }

    private String operatorName(Long tenantId, Long id) {
        try {
            var account = identities.requireAccount(tenantId, id);
            return account.practitionerId() == null ? account.username()
                    : organizations.requireStaff(tenantId, account.practitionerId()).practitioner().fullName();
        } catch (BusinessException ex) {
            if (ex.status().value() != 404) throw ex;
            return "人员记录缺失";
        }
    }

    private static Instant orderTime(OrderView order, String type) {
        return LONG_TERM.equals(type) ? order.signedAt() : order.authoredAt();
    }

    private static String orderText(OrderView order) {
        String dose = order.dosageAmount() == null ? null : order.dosageAmount().stripTrailingZeros().toPlainString()
                + (order.dosageUnit() == null ? "" : " " + order.dosageUnit());
        return String.join("  ", java.util.stream.Stream.of(order.itemName(), dose, order.routeCode(),
                order.frequencyCode(), order.instructions()).filter(text -> text != null && !text.isBlank()).toList());
    }

    private static String gender(String code) {
        if (code == null) return null;
        return switch (code) {
            case "1" -> "男";
            case "2" -> "女";
            default -> "未知";
        };
    }

    private static String age(EpisodeView episode) {
        if (episode.birthDate() == null || episode.admittedAt() == null) return null;
        var admittedDate = episode.admittedAt().atZone(BusinessTime.ZONE).toLocalDate();
        if (episode.birthDate().isAfter(admittedDate)) return null;
        Period age = Period.between(episode.birthDate(), admittedDate);
        if (age.getYears() > 0) return age.getYears() + "岁";
        if (age.getMonths() > 0) return age.getMonths() + "月";
        return age.getDays() + "天";
    }
}
