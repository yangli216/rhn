package com.rhn.inpatient.application;

import com.rhn.inpatient.domain.InpatientWardDepartment;
import com.rhn.inpatient.domain.ServiceLocation;
import com.rhn.inpatient.infrastructure.InpatientBedOccupancyRepository;
import com.rhn.inpatient.infrastructure.InpatientWardDepartmentRepository;
import com.rhn.inpatient.infrastructure.ServiceLocationRepository;
import com.rhn.platform.organization.api.DepartmentDeactivationGuard;
import com.rhn.platform.organization.api.DepartmentExtensionSynchronizer;
import com.rhn.platform.organization.api.DepartmentView;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.time.BusinessTime;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.conflict;

/**
 * Keeps a default 1:1 inpatient ward synchronized with each active NURSING department
 * while preserving multi-ward (N:1) manual layouts and blocking deactivation when beds are occupied.
 */
@Component
public class InpatientWardExtensionSynchronizer implements DepartmentExtensionSynchronizer, DepartmentDeactivationGuard {
    private static final List<String> LINK_RELATION_TYPES = List.of("CLINICAL_SUPPORT", "BUSINESS_MANAGEMENT");

    private final ServiceLocationRepository locations;
    private final InpatientWardDepartmentRepository wardDepartments;
    private final InpatientBedOccupancyRepository occupancies;
    private final OrganizationDirectory organizations;

    public InpatientWardExtensionSynchronizer(ServiceLocationRepository locations,
                                              InpatientWardDepartmentRepository wardDepartments,
                                              InpatientBedOccupancyRepository occupancies,
                                              OrganizationDirectory organizations) {
        this.locations = locations;
        this.wardDepartments = wardDepartments;
        this.occupancies = occupancies;
        this.organizations = organizations;
    }

    @Override
    public void requireDeactivationReady(Long tenantId, DepartmentView department) {
        if (department == null || department.organizationId() == null) return;
        List<ServiceLocation> wards = locations
                .findByTenantIdAndOrganizationIdAndDepartmentIdAndLocationTypeOrderBySortOrderAscCodeAsc(
                        tenantId, department.organizationId(), department.id(), "WARD");
        requireNoOccupiedBeds(tenantId, department.name(), wards);
    }

    @Override
    public void synchronize(Long tenantId, DepartmentView department, Long actorId) {
        if (department == null || department.organizationId() == null) return;
        List<ServiceLocation> wards = locations
                .findByTenantIdAndOrganizationIdAndDepartmentIdAndLocationTypeOrderBySortOrderAscCodeAsc(
                        tenantId, department.organizationId(), department.id(), "WARD");
        boolean isNursing = "NURSING".equals(department.sdDepartmentProperty());
        boolean deptActive = "ACTIVE".equals(department.sdOrgStatus());
        LocalDate validFrom = department.validFrom() == null ? BusinessTime.today() : department.validFrom();

        if (!isNursing) {
            if (wards.isEmpty()) return;
            requireNoOccupiedBeds(tenantId, department.name(), wards);
            deactivateWards(wards, department.validTo(), actorId);
            return;
        }

        if (wards.isEmpty()) {
            if (!deptActive) return;
            String code = nextAvailableWardCode(tenantId, department.organizationId(), department.code());
            ServiceLocation createdWard = locations.saveAndFlush(new ServiceLocation(
                    tenantId, department.organizationId(), department.id(), null, code, department.name(),
                    "WARD", Math.max(0, department.sortOrder()), "ACTIVE", validFrom, department.validTo(), actorId));
            seedInitialClinicalDepartments(tenantId, department, createdWard.id(), actorId);
            return;
        }

        if (wards.size() == 1) {
            ServiceLocation ward = wards.get(0);
            if (!deptActive) {
                requireNoOccupiedBeds(tenantId, department.name(), wards);
            }
            String targetStatus = deptActive ? "ACTIVE" : "INACTIVE";
            int targetSort = Math.max(0, department.sortOrder());
            if (!Objects.equals(ward.name(), department.name())
                    || !Objects.equals(ward.status(), targetStatus)
                    || ward.sortOrder() != targetSort
                    || !Objects.equals(ward.validFrom(), validFrom)
                    || !Objects.equals(ward.validTo(), department.validTo())) {
                ward.updateArchive(department.id(), null, ward.code(), department.name(),
                        targetSort, targetStatus, validFrom, department.validTo(), ward.revision(), actorId);
                locations.saveAndFlush(ward);
            }
            return;
        }

        if (!deptActive) {
            requireNoOccupiedBeds(tenantId, department.name(), wards);
            deactivateWards(wards, department.validTo(), actorId);
        }
    }

    private void deactivateWards(List<ServiceLocation> wards, LocalDate deptValidTo, Long actorId) {
        for (ServiceLocation ward : wards) {
            if ("INACTIVE".equals(ward.status())) continue;
            LocalDate validTo = ward.validTo() == null ? deptValidTo : ward.validTo();
            if (validTo != null && validTo.isBefore(ward.validFrom())) {
                validTo = ward.validFrom();
            }
            ward.updateArchive(ward.departmentId(), ward.parentId(), ward.code(), ward.name(),
                    ward.sortOrder(), "INACTIVE", ward.validFrom(), validTo, ward.revision(), actorId);
            locations.saveAndFlush(ward);
        }
    }

    private void requireNoOccupiedBeds(Long tenantId, String departmentName, List<ServiceLocation> wards) {
        List<Long> wardIds = wards.stream().map(ServiceLocation::id).toList();
        List<String> occupiedBeds = InpatientWardBedService.findOccupiedBedNames(
                tenantId, locations, occupancies, wardIds);
        if (!occupiedBeds.isEmpty()) {
            throw conflict("INPATIENT_NURSING_DEPT_HAS_OCCUPIED_BEDS",
                    "护理单元“" + departmentName + "”下仍有在床患者（床位：" + String.join("、", occupiedBeds) + "），请先办理转床或出院后再操作");
        }
    }

    private void seedInitialClinicalDepartments(Long tenantId, DepartmentView department, Long wardId, Long actorId) {
        Long organizationId = department.organizationId();
        Map<Long, DepartmentView> deptById = organizations.listDepartments(tenantId, organizationId).stream()
                .collect(Collectors.toMap(DepartmentView::id, Function.identity(), (a, b) -> a));
        LinkedHashSet<Long> clinicalIds = new LinkedHashSet<>();

        for (DepartmentView ancestor : organizations.departmentLineage(tenantId, organizationId, department.id())) {
            if (Objects.equals(ancestor.id(), department.id())) continue;
            if (isActiveClinical(ancestor)) {
                clinicalIds.add(ancestor.id());
                break;
            }
        }
        for (Long relatedId : organizations.activeRelatedDepartmentIds(
                tenantId, department.id(), LINK_RELATION_TYPES, BusinessTime.today())) {
            if (isActiveClinical(deptById.get(relatedId))) {
                clinicalIds.add(relatedId);
            }
        }
        for (Long clinicalId : clinicalIds) {
            wardDepartments.saveAndFlush(new InpatientWardDepartment(
                    tenantId, organizationId, wardId, clinicalId, actorId));
        }
    }

    private boolean isActiveClinical(DepartmentView department) {
        return department != null
                && "ACTIVE".equals(department.sdOrgStatus())
                && "CLINICAL".equals(department.sdDepartmentProperty());
    }

    private String nextAvailableWardCode(Long tenantId, Long organizationId, String rawCode) {
        String base = rawCode == null || rawCode.isBlank() ? "WARD" : rawCode.trim();
        if (base.length() > 64) base = base.substring(0, 64);
        if (!locations.existsByTenantIdAndOrganizationIdAndCode(tenantId, organizationId, base)) {
            return base;
        }
        String prefixed = base.startsWith("WARD-") ? base : "WARD-" + base;
        String capped = prefixed.length() > 64 ? prefixed.substring(0, 64) : prefixed;
        if (!locations.existsByTenantIdAndOrganizationIdAndCode(tenantId, organizationId, capped)) {
            return capped;
        }
        for (int index = 1; index < 1000; index++) {
            String suffix = "-" + index;
            int maxPrefix = 64 - suffix.length();
            String candidate = (capped.length() > maxPrefix ? capped.substring(0, maxPrefix) : capped) + suffix;
            if (!locations.existsByTenantIdAndOrganizationIdAndCode(tenantId, organizationId, candidate)) {
                return candidate;
            }
        }
        return "WARD-" + GlobalIds.next();
    }
}
