package com.rhn.inpatient.application;

import com.rhn.inpatient.api.InpatientWardBedViews.BatchCreateBedsResultView;
import com.rhn.inpatient.api.InpatientWardBedViews.BedArchiveView;
import com.rhn.inpatient.api.InpatientWardBedViews.BedChargeItemOptionView;
import com.rhn.inpatient.api.InpatientWardBedViews.ResponsibleNurseOptionView;
import com.rhn.inpatient.api.InpatientWardBedViews.RoomArchiveView;
import com.rhn.inpatient.api.InpatientWardBedViews.WardArchiveView;
import com.rhn.inpatient.api.InpatientWardBedViews.WardBedDirectoryView;
import com.rhn.inpatient.api.InpatientWardBedViews.WardBedMaintenanceOptionsView;
import com.rhn.inpatient.api.InpatientWardBedViews.WardDepartmentLinkView;
import com.rhn.inpatient.api.InpatientWardBedViews.WardDepartmentOptionView;
import com.rhn.inpatient.domain.CareEpisodeStatus;
import com.rhn.inpatient.domain.InpatientBedOccupancy;
import com.rhn.inpatient.domain.InpatientBedProfile;
import com.rhn.inpatient.domain.InpatientRoomProfile;
import com.rhn.inpatient.domain.InpatientWardDepartment;
import com.rhn.inpatient.domain.ServiceLocation;
import com.rhn.inpatient.infrastructure.InpatientBedOccupancyRepository;
import com.rhn.inpatient.infrastructure.InpatientBedProfileRepository;
import com.rhn.inpatient.infrastructure.InpatientEpisodeDetailRepository;
import com.rhn.inpatient.infrastructure.InpatientRoomProfileRepository;
import com.rhn.inpatient.infrastructure.InpatientWardDepartmentRepository;
import com.rhn.inpatient.infrastructure.ServiceLocationRepository;
import com.rhn.healthcore.api.ResidentDirectory;
import com.rhn.healthcore.api.ResidentDirectory.ResidentSnapshot;
import com.rhn.platform.dictionary.api.DictionaryDirectory;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory;
import com.rhn.platform.masterdata.api.CatalogLifecycleDirectory.CatalogOperationalSnapshot;
import com.rhn.platform.masterdata.api.MasterDataViews.PriceView;
import com.rhn.platform.masterdata.api.MasterDataViews.ServiceView;
import com.rhn.platform.masterdata.api.ServiceCatalogDirectory;
import com.rhn.platform.organization.api.DepartmentBusinessPolicy;
import com.rhn.platform.organization.api.DepartmentView;
import com.rhn.platform.organization.api.OrganizationDirectory;
import com.rhn.platform.organization.api.PositionStaffRef;
import com.rhn.platform.organization.api.PractitionerQualificationDirectory;
import com.rhn.platform.organization.api.StaffDetailView;
import com.rhn.platform.organization.api.StaffView;
import com.rhn.shared.api.RevisionGuard;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import com.rhn.shared.id.GlobalIds;
import com.rhn.shared.text.Strings;
import com.rhn.shared.time.BusinessTime;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.rhn.shared.api.BusinessErrors.badRequest;
import static com.rhn.shared.api.BusinessErrors.conflict;
import static com.rhn.shared.api.BusinessErrors.forbidden;
import static com.rhn.shared.api.BusinessErrors.notFound;

/** 病区、病房、床位三级档案及病区-临床科室多对多关联维护服务。 */
@Service
public class InpatientWardBedService {
    public static final String MANAGE_AUTHORITY = "INPATIENT.BED_ARCHIVE.MANAGE";
    public static final String NURSING_GROUP_DICTIONARY = "VIS_NURSING_GROUP";

    private static final Set<String> LOCATION_TYPES = Set.of("WARD", "ROOM", "BED");
    private static final Set<String> ARCHIVE_STATUSES = Set.of("ACTIVE", "INACTIVE");
    private static final Set<String> ROOM_TYPES = Set.of("ORDINARY", "SINGLE", "ISOLATION", "RESCUE");
    private static final Set<String> BED_TYPES = Set.of("PHYSICAL", "EXTRA", "VIRTUAL", "HOME");
    private static final Set<String> GENDER_RESTRICTIONS = Set.of("ANY", "1", "2");
    private static final Set<CareEpisodeStatus> ACTIVE_EPISODE_STATUSES = Set.of(
            CareEpisodeStatus.PLANNED, CareEpisodeStatus.PENDING_BED, CareEpisodeStatus.ADMITTED,
            CareEpisodeStatus.ON_LEAVE, CareEpisodeStatus.DISCHARGE_PENDING);
    private static final int MAX_BATCH_SIZE = 200;

    private final ExecutionContextProvider contextProvider;
    private final OrganizationDirectory organizations;
    private final PractitionerQualificationDirectory qualifications;
    private final CatalogLifecycleDirectory catalog;
    private final ServiceCatalogDirectory serviceCatalog;
    private final DictionaryDirectory dictionaries;
    private final ResidentDirectory residents;
    private final ServiceLocationRepository locations;
    private final InpatientRoomProfileRepository roomProfiles;
    private final InpatientBedProfileRepository bedProfiles;
    private final InpatientWardDepartmentRepository wardDepartments;
    private final InpatientBedOccupancyRepository occupancies;
    private final InpatientEpisodeDetailRepository episodeDetails;

    public InpatientWardBedService(
            ExecutionContextProvider contextProvider,
            OrganizationDirectory organizations,
            PractitionerQualificationDirectory qualifications,
            CatalogLifecycleDirectory catalog,
            ServiceCatalogDirectory serviceCatalog,
            DictionaryDirectory dictionaries,
            ResidentDirectory residents,
            ServiceLocationRepository locations,
            InpatientRoomProfileRepository roomProfiles,
            InpatientBedProfileRepository bedProfiles,
            InpatientWardDepartmentRepository wardDepartments,
            InpatientBedOccupancyRepository occupancies,
            InpatientEpisodeDetailRepository episodeDetails) {
        this.contextProvider = contextProvider;
        this.organizations = organizations;
        this.qualifications = qualifications;
        this.catalog = catalog;
        this.serviceCatalog = serviceCatalog;
        this.dictionaries = dictionaries;
        this.residents = residents;
        this.locations = locations;
        this.roomProfiles = roomProfiles;
        this.bedProfiles = bedProfiles;
        this.wardDepartments = wardDepartments;
        this.occupancies = occupancies;
        this.episodeDetails = episodeDetails;
    }

    @Transactional(readOnly = true)
    public WardBedDirectoryView directory() {
        ExecutionContext context = requireManageContext();
        return loadDirectory(context);
    }

    @Transactional(readOnly = true)
    public WardBedMaintenanceOptionsView options() {
        ExecutionContext context = requireManageContext();
        LocalDate today = BusinessTime.today();
        List<DepartmentView> departments = organizations.listDepartments(context.tenantId(), context.organizationId());
        List<WardDepartmentOptionView> nursingDepts = departments.stream()
                .filter(dept -> "NURSING".equals(dept.sdDepartmentProperty()) && "ACTIVE".equals(dept.sdOrgStatus()))
                .map(dept -> new WardDepartmentOptionView(dept.id(), dept.code(), dept.name()))
                .toList();
        List<WardDepartmentOptionView> clinicalDepts = departments.stream()
                .filter(dept -> "CLINICAL".equals(dept.sdDepartmentProperty())
                        && DepartmentBusinessPolicy.active(dept, today))
                .map(dept -> new WardDepartmentOptionView(dept.id(), dept.code(), dept.name()))
                .toList();
        List<ResponsibleNurseOptionView> nurses = resolveNurseOptions(context, departments, today);
        List<BedChargeItemOptionView> chargeItems = searchChargeItems(null);
        return new WardBedMaintenanceOptionsView(nursingDepts, clinicalDepts, nurses, chargeItems);
    }

    @Transactional(readOnly = true)
    public List<BedChargeItemOptionView> searchChargeItems(String query) {
        ExecutionContext context = requireManageContext();
        LocalDate today = BusinessTime.today();
        return serviceCatalog.searchBedChargeServices(Strings.trimToNull(query), context.organizationId(), today)
                .stream()
                .map(value -> toChargeItemOption(value))
                .filter(Objects::nonNull)
                .toList();
    }

    @Transactional
    public WardArchiveView createWard(SaveWardCommand input) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        String code = requireCode(input.code(), "INPATIENT_WARD_CODE_REQUIRED", "病区编码不能为空");
        String name = requireName(input.name(), "INPATIENT_WARD_NAME_REQUIRED", "病区名称不能为空");
        String status = normalizeStatus(input.status());
        LocalDate validFrom = input.validFrom() == null ? BusinessTime.today() : input.validFrom();
        validatePeriod(validFrom, input.validTo());
        int sortOrder = validateSortOrder(input.sortOrder());

        if (locations.existsByTenantIdAndOrganizationIdAndCode(context.tenantId(), context.organizationId(), code)) {
            throw conflict("INPATIENT_WARD_CODE_DUPLICATE", "病区编码已存在：" + code);
        }
        DepartmentView nursingDept = requireNursingDepartment(context, input.nursingDepartmentId());
        List<Long> targetClinicalIds = validateClinicalDepartments(context, input.clinicalDepartmentIds());

        ServiceLocation ward = locations.saveAndFlush(new ServiceLocation(
                context.tenantId(), context.organizationId(), nursingDept.id(), null,
                code, name, "WARD", sortOrder, status, validFrom, input.validTo(), actorId));
        for (Long deptId : targetClinicalIds) {
            wardDepartments.save(new InpatientWardDepartment(
                    context.tenantId(), context.organizationId(), ward.id(), deptId, actorId));
        }
        wardDepartments.flush();
        return requireWardArchive(context, ward.id());
    }

    @Transactional
    public WardArchiveView updateWard(Long wardId, UpdateWardCommand input) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        ServiceLocation ward = lockWard(context, wardId);
        String code = requireCode(input.code(), "INPATIENT_WARD_CODE_REQUIRED", "病区编码不能为空");
        String name = requireName(input.name(), "INPATIENT_WARD_NAME_REQUIRED", "病区名称不能为空");
        String status = normalizeStatus(input.status());
        LocalDate validFrom = input.validFrom() == null ? ward.validFrom() : input.validFrom();
        validatePeriod(validFrom, input.validTo());
        int sortOrder = validateSortOrder(input.sortOrder());

        if (locations.existsByTenantIdAndOrganizationIdAndCodeAndIdNot(
                context.tenantId(), context.organizationId(), code, ward.id())) {
            throw conflict("INPATIENT_WARD_CODE_DUPLICATE", "病区编码已存在：" + code);
        }
        DepartmentView nursingDept = requireNursingDepartment(context, input.nursingDepartmentId());
        boolean departmentChanged = !Objects.equals(ward.departmentId(), nursingDept.id());
        if ("INACTIVE".equals(status) || departmentChanged) {
            ensureWardHasNoOccupiedBeds(context, ward,
                    departmentChanged && !"INACTIVE".equals(status) ? "调整病区所属护理单元" : "停用病区");
        }
        List<Long> targetClinicalIds = input.clinicalDepartmentIds() == null
                ? null
                : applyWardClinicalDepartments(context, ward, input.clinicalDepartmentIds(), actorId);

        RevisionGuard.run("INPATIENT_WARD_REVISION_CONFLICT", "病区档案已被其他人修改，请刷新后重试", () -> {
            try {
                ward.updateArchive(nursingDept.id(), null, code, name, sortOrder, status,
                        validFrom, input.validTo(), input.expectedRevision(), actorId);
            } catch (IllegalStateException exception) {
                throw conflict("INPATIENT_WARD_REVISION_CONFLICT", "病区档案已被其他人修改，请刷新后重试");
            }
            locations.saveAndFlush(ward);
        });
        if (departmentChanged) {
            cascadeDepartmentToChildren(context.tenantId(), ward.id(), nursingDept.id(), actorId);
        }
        if (targetClinicalIds != null) {
            wardDepartments.flush();
        }
        return requireWardArchive(context, ward.id());
    }

    @Transactional
    public WardArchiveView saveWardDepartments(Long wardId, long expectedRevision, Collection<Long> clinicalDepartmentIds) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        ServiceLocation ward = lockWard(context, wardId);
        RevisionGuard.run("INPATIENT_WARD_REVISION_CONFLICT", "病区档案已被其他人修改，请刷新后重试", () -> {
            if (ward.revision() != expectedRevision) {
                throw conflict("INPATIENT_WARD_REVISION_CONFLICT", "病区档案已被其他人修改，请刷新后重试");
            }
            applyWardClinicalDepartments(context, ward, clinicalDepartmentIds, actorId);
            ward.changeArchiveStatus(ward.status(), expectedRevision, actorId);
            locations.saveAndFlush(ward);
            wardDepartments.flush();
        });
        return requireWardArchive(context, ward.id());
    }

    @Transactional
    public WardArchiveView changeWardStatus(Long wardId, long expectedRevision, String requestedStatus) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        String status = normalizeStatus(requestedStatus);
        ServiceLocation ward = lockWard(context, wardId);
        if ("INACTIVE".equals(status)) {
            ensureWardHasNoOccupiedBeds(context, ward);
        }
        RevisionGuard.run("INPATIENT_WARD_REVISION_CONFLICT", "病区档案已被其他人修改，请刷新后重试", () -> {
            try {
                ward.changeArchiveStatus(status, expectedRevision, actorId);
            } catch (IllegalStateException exception) {
                throw conflict("INPATIENT_WARD_REVISION_CONFLICT", "病区档案已被其他人修改，请刷新后重试");
            }
            locations.saveAndFlush(ward);
        });
        return requireWardArchive(context, ward.id());
    }

    @Transactional
    public RoomArchiveView createRoom(CreateRoomCommand input) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        ServiceLocation ward = lockWard(context, input.wardId());
        String roomNo = requireName(input.roomNo(), "INPATIENT_ROOM_NO_REQUIRED", "房间号不能为空");
        String roomType = normalizeRoomType(input.roomType());
        String genderRestriction = normalizeGenderRestriction(input.genderRestriction());
        String status = normalizeStatus(input.status());
        LocalDate validFrom = input.validFrom() == null ? BusinessTime.today() : input.validFrom();
        validatePeriod(validFrom, input.validTo());
        int sortOrder = validateSortOrder(input.sortOrder());

        if ("ACTIVE".equals(status) && !"ACTIVE".equals(ward.status())) {
            throw conflict("INPATIENT_PARENT_WARD_INACTIVE", "所属病区已停用，不能启用下级病房");
        }
        ensureRoomNameUniqueInWard(context, ward.id(), roomNo, null);
        String code = generateLocationCode("ROOM");

        ServiceLocation room = locations.saveAndFlush(new ServiceLocation(
                context.tenantId(), context.organizationId(), ward.departmentId(), ward.id(),
                code, roomNo, "ROOM", sortOrder, status, validFrom, input.validTo(), actorId));
        roomProfiles.saveAndFlush(new InpatientRoomProfile(
                room.id(), context.tenantId(), roomType, genderRestriction, actorId));
        return requireRoomArchive(context, room.id());
    }

    @Transactional
    public RoomArchiveView updateRoom(Long roomId, UpdateRoomCommand input) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        ServiceLocation existingRoom = requireRoom(context, roomId);
        Long targetWardId = input.wardId() == null ? existingRoom.parentId() : input.wardId();
        Map<Long, ServiceLocation> lockedWards = lockWards(context, List.of(existingRoom.parentId(), targetWardId));
        ServiceLocation targetWard = lockedWards.get(targetWardId);
        ServiceLocation room = locations.findLocked(roomId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_ROOM_NOT_FOUND", "病房不存在"));
        InpatientRoomProfile profile = roomProfiles.findLocked(context.tenantId(), roomId)
                .orElseThrow(() -> notFound("INPATIENT_ROOM_PROFILE_MISSING", "病房档案不存在"));

        String roomNo = requireName(input.roomNo(), "INPATIENT_ROOM_NO_REQUIRED", "房间号不能为空");
        String roomType = normalizeRoomType(input.roomType());
        String genderRestriction = normalizeGenderRestriction(input.genderRestriction());
        String status = normalizeStatus(input.status());
        LocalDate validFrom = input.validFrom() == null ? room.validFrom() : input.validFrom();
        validatePeriod(validFrom, input.validTo());
        int sortOrder = validateSortOrder(input.sortOrder());

        if ("INACTIVE".equals(status)) {
            ensureRoomHasNoOccupiedBeds(context, room);
        } else if (!"ACTIVE".equals(targetWard.status())) {
            throw conflict("INPATIENT_PARENT_WARD_INACTIVE", "目标病区已停用，不能启用病房");
        }
        if (!Objects.equals(room.parentId(), targetWard.id())) {
            ensureRoomHasNoOccupiedBeds(context, room);
        }
        ensureRoomNameUniqueInWard(context, targetWard.id(), roomNo, room.id());

        RevisionGuard.run("INPATIENT_ROOM_REVISION_CONFLICT", "病房档案已被其他人修改，请刷新后重试", () -> {
            try {
                room.updateArchive(targetWard.departmentId(), targetWard.id(), room.code(), roomNo, sortOrder,
                        status, validFrom, input.validTo(), input.expectedLocationRevision(), actorId);
                profile.updateArchive(roomType, genderRestriction, input.expectedProfileRevision(), actorId);
            } catch (IllegalStateException exception) {
                throw conflict("INPATIENT_ROOM_REVISION_CONFLICT", "病房档案已被其他人修改，请刷新后重试");
            }
            locations.saveAndFlush(room);
            roomProfiles.saveAndFlush(profile);
        });
        return requireRoomArchive(context, room.id());
    }

    @Transactional
    public RoomArchiveView changeRoomStatus(Long roomId, long expectedLocationRevision,
                                            long expectedProfileRevision, String requestedStatus) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        String status = normalizeStatus(requestedStatus);
        ServiceLocation existingRoom = requireRoom(context, roomId);
        ServiceLocation ward = lockWard(context, existingRoom.parentId());
        ServiceLocation room = locations.findLocked(roomId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_ROOM_NOT_FOUND", "病房不存在"));
        InpatientRoomProfile profile = roomProfiles.findLocked(context.tenantId(), roomId)
                .orElseThrow(() -> notFound("INPATIENT_ROOM_PROFILE_MISSING", "病房档案不存在"));

        if ("INACTIVE".equals(status)) {
            ensureRoomHasNoOccupiedBeds(context, room);
        } else if (!"ACTIVE".equals(ward.status())) {
            throw conflict("INPATIENT_PARENT_WARD_INACTIVE", "所属病区已停用，不能启用病房");
        }

        RevisionGuard.run("INPATIENT_ROOM_REVISION_CONFLICT", "病房档案已被其他人修改，请刷新后重试", () -> {
            if (profile.revision() != expectedProfileRevision) {
                throw conflict("INPATIENT_ROOM_REVISION_CONFLICT", "病房档案已被其他人修改，请刷新后重试");
            }
            try {
                room.changeArchiveStatus(status, expectedLocationRevision, actorId);
            } catch (IllegalStateException exception) {
                throw conflict("INPATIENT_ROOM_REVISION_CONFLICT", "病房档案已被其他人修改，请刷新后重试");
            }
            locations.saveAndFlush(room);
        });
        return requireRoomArchive(context, room.id());
    }

    @Transactional
    public BedArchiveView createBed(CreateBedCommand input) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        ServiceLocation roomMeta = requireRoom(context, input.roomId());
        ServiceLocation ward = lockWard(context, roomMeta.parentId());
        ServiceLocation room = locations.findLocked(roomMeta.id(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_ROOM_NOT_FOUND", "病房不存在"));

        String bedNo = requireName(input.bedNo(), "INPATIENT_BED_NO_REQUIRED", "床号不能为空");
        String bedType = normalizeBedType(input.bedType());
        String genderRestriction = normalizeGenderRestriction(input.genderRestriction());
        String status = normalizeStatus(input.status());
        LocalDate validFrom = input.validFrom() == null ? BusinessTime.today() : input.validFrom();
        validatePeriod(validFrom, input.validTo());
        int sortOrder = validateSortOrder(input.sortOrder());
        String nursingGroupCode = validateNursingGroup(context.tenantId(), input.nursingGroupCode());
        validateResponsibleNurse(context, input.responsibleNurseId());
        Long chargeCatalogItemId = validateBedChargeCatalogItem(context, input.chargeCatalogItemId(), "ACTIVE".equals(status));

        if ("ACTIVE".equals(status) && (!"ACTIVE".equals(ward.status()) || !"ACTIVE".equals(room.status()))) {
            throw conflict("INPATIENT_PARENT_LOCATION_INACTIVE", "所属病区或病房已停用，不能启用床位");
        }
        ensureBedNoUniqueInRoom(context, room.id(), bedNo, null);
        String code = generateLocationCode("BED");

        ServiceLocation bedLocation = locations.saveAndFlush(new ServiceLocation(
                context.tenantId(), context.organizationId(), ward.departmentId(), room.id(),
                code, bedNo, "BED", sortOrder, status, validFrom, input.validTo(), actorId));
        bedProfiles.saveAndFlush(new InpatientBedProfile(
                bedLocation.id(), context.tenantId(), bedType, genderRestriction,
                nursingGroupCode, input.responsibleNurseId(), chargeCatalogItemId, actorId));
        return requireBedArchive(context, bedLocation.id());
    }

    @Transactional
    public BedArchiveView updateBed(Long bedId, UpdateBedCommand input) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        ServiceLocation existingBed = requireBedLocation(context, bedId);
        ServiceLocation existingRoom = requireRoom(context, existingBed.parentId());
        Long targetRoomId = input.roomId() == null ? existingRoom.id() : input.roomId();
        ServiceLocation targetRoomMeta = requireRoom(context, targetRoomId);

        lockWards(context, List.of(existingRoom.parentId(), targetRoomMeta.parentId()));
        ServiceLocation targetRoom = locations.findLocked(targetRoomMeta.id(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_ROOM_NOT_FOUND", "目标病房不存在"));
        ServiceLocation targetWard = locations.findByIdAndTenantId(targetRoom.parentId(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_WARD_NOT_FOUND", "目标病区不存在"));
        ServiceLocation bedLocation = locations.findLocked(bedId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位不存在"));
        InpatientBedProfile profile = bedProfiles.findLocked(context.tenantId(), bedId)
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位档案不存在"));

        String bedNo = requireName(input.bedNo(), "INPATIENT_BED_NO_REQUIRED", "床号不能为空");
        String bedType = normalizeBedType(input.bedType());
        String genderRestriction = normalizeGenderRestriction(input.genderRestriction());
        String status = normalizeStatus(input.status());
        LocalDate validFrom = input.validFrom() == null ? bedLocation.validFrom() : input.validFrom();
        validatePeriod(validFrom, input.validTo());
        int sortOrder = validateSortOrder(input.sortOrder());
        String nursingGroupCode = validateNursingGroup(context.tenantId(), input.nursingGroupCode());
        validateResponsibleNurse(context, input.responsibleNurseId());
        Long chargeCatalogItemId = validateBedChargeCatalogItem(context, input.chargeCatalogItemId(), "ACTIVE".equals(status));

        boolean occupied = occupancies.findByTenantIdAndBedLocationId(context.tenantId(), bedId).isPresent();
        if ("INACTIVE".equals(status) && occupied) {
            throw conflict("INPATIENT_BED_OCCUPIED",
                    "无法停用床位 " + bedLocation.name() + "：该床位当前有患者占用（床号 " + bedLocation.name() + "）");
        }
        if (!Objects.equals(bedLocation.parentId(), targetRoom.id()) && occupied) {
            throw conflict("INPATIENT_BED_OCCUPIED",
                    "床位 " + bedLocation.name() + " 当前有患者占用，请先办理转床后再调整所属病房");
        }
        if ("ACTIVE".equals(status) && (!"ACTIVE".equals(targetWard.status()) || !"ACTIVE".equals(targetRoom.status()))) {
            throw conflict("INPATIENT_PARENT_LOCATION_INACTIVE", "所属病区或病房已停用，不能启用床位");
        }
        ensureBedNoUniqueInRoom(context, targetRoom.id(), bedNo, bedLocation.id());

        RevisionGuard.run("INPATIENT_BED_REVISION_CONFLICT", "床位档案已被其他人修改，请刷新后重试", () -> {
            try {
                bedLocation.updateArchive(targetWard.departmentId(), targetRoom.id(), bedLocation.code(), bedNo,
                        sortOrder, status, validFrom, input.validTo(), input.expectedLocationRevision(), actorId);
                profile.updateArchive(bedType, genderRestriction, nursingGroupCode,
                        input.responsibleNurseId(), chargeCatalogItemId, input.expectedProfileRevision(), actorId);
            } catch (IllegalStateException exception) {
                throw conflict("INPATIENT_BED_REVISION_CONFLICT", "床位档案已被其他人修改，请刷新后重试");
            }
            locations.saveAndFlush(bedLocation);
            bedProfiles.saveAndFlush(profile);
        });
        return requireBedArchive(context, bedLocation.id());
    }

    @Transactional
    public BedArchiveView changeBedArchiveStatus(Long bedId, long expectedLocationRevision,
                                                 long expectedProfileRevision, String requestedStatus) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        String status = normalizeStatus(requestedStatus);
        ServiceLocation existingBed = requireBedLocation(context, bedId);
        ServiceLocation room = requireRoom(context, existingBed.parentId());
        ServiceLocation ward = lockWard(context, room.parentId());
        ServiceLocation bedLocation = locations.findLocked(bedId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位不存在"));
        InpatientBedProfile profile = bedProfiles.findLocked(context.tenantId(), bedId)
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位档案不存在"));

        if ("INACTIVE".equals(status)) {
            if (occupancies.findByTenantIdAndBedLocationId(context.tenantId(), bedId).isPresent()) {
                throw conflict("INPATIENT_BED_OCCUPIED",
                        "无法停用床位 " + bedLocation.name() + "：该床位当前有患者占用（床号 " + bedLocation.name() + "）");
            }
        } else {
            if (!"ACTIVE".equals(ward.status()) || !"ACTIVE".equals(room.status())) {
                throw conflict("INPATIENT_PARENT_LOCATION_INACTIVE", "所属病区或病房已停用，不能启用床位");
            }
            validateBedChargeCatalogItem(context, profile.chargeCatalogItemId(), true);
        }

        RevisionGuard.run("INPATIENT_BED_REVISION_CONFLICT", "床位档案已被其他人修改，请刷新后重试", () -> {
            if (profile.revision() != expectedProfileRevision) {
                throw conflict("INPATIENT_BED_REVISION_CONFLICT", "床位档案已被其他人修改，请刷新后重试");
            }
            try {
                bedLocation.changeArchiveStatus(status, expectedLocationRevision, actorId);
            } catch (IllegalStateException exception) {
                throw conflict("INPATIENT_BED_REVISION_CONFLICT", "床位档案已被其他人修改，请刷新后重试");
            }
            locations.saveAndFlush(bedLocation);
        });
        return requireBedArchive(context, bedLocation.id());
    }

    @Transactional
    public BatchCreateBedsResultView batchCreateBeds(BatchCreateBedsCommand input) {
        ExecutionContext context = requireManageContext();
        Long actorId = requireActor(context);
        ServiceLocation roomMeta = requireRoom(context, input.roomId());
        ServiceLocation ward = lockWard(context, roomMeta.parentId());
        ServiceLocation room = locations.findLocked(roomMeta.id(), context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_ROOM_NOT_FOUND", "病房不存在"));
        if (!"ACTIVE".equals(ward.status()) || !"ACTIVE".equals(room.status())) {
            throw conflict("INPATIENT_PARENT_LOCATION_INACTIVE", "所属病区或病房已停用，不能批量建床");
        }
        if (input.startNo() < 1 || input.endNo() < input.startNo()) {
            throw badRequest("INPATIENT_BED_BATCH_RANGE_INVALID", "床号起止范围不合法");
        }
        int count = input.endNo() - input.startNo() + 1;
        if (count > MAX_BATCH_SIZE) {
            throw badRequest("INPATIENT_BED_BATCH_TOO_LARGE", "单次批量建床最多 " + MAX_BATCH_SIZE + " 张床位");
        }
        int padWidth = input.padWidth() == null ? 2 : input.padWidth();
        if (padWidth < 1 || padWidth > 6) {
            throw badRequest("INPATIENT_BED_BATCH_RANGE_INVALID", "床号补零位数必须在 1 到 6 之间");
        }
        String prefix = Strings.trimToNull(input.prefix());
        String bedType = normalizeBedType(input.bedType());
        String genderRestriction = normalizeGenderRestriction(input.genderRestriction());
        LocalDate validFrom = input.validFrom() == null ? BusinessTime.today() : input.validFrom();
        validatePeriod(validFrom, input.validTo());
        String nursingGroupCode = validateNursingGroup(context.tenantId(), input.nursingGroupCode());
        validateResponsibleNurse(context, input.responsibleNurseId());
        Long chargeCatalogItemId = validateBedChargeCatalogItem(context, input.chargeCatalogItemId(), true);

        List<ServiceLocation> existingBeds = locations.findByTenantIdAndParentIdAndLocationTypeOrderBySortOrderAscCodeAsc(
                context.tenantId(), room.id(), "BED");
        Set<String> existingNames = existingBeds.stream()
                .map(loc -> loc.name().trim().toLowerCase(Locale.ROOT))
                .collect(Collectors.toSet());
        int baseSort = existingBeds.stream().mapToInt(ServiceLocation::sortOrder).max().orElse(0);

        List<String> plannedNos = new ArrayList<>(count);
        List<String> conflicts = new ArrayList<>();
        String format = "%0" + padWidth + "d";
        for (int n = input.startNo(); n <= input.endNo(); n++) {
            String bedNo = (prefix == null ? "" : prefix) + String.format(Locale.ROOT, format, n);
            plannedNos.add(bedNo);
            if (existingNames.contains(bedNo.toLowerCase(Locale.ROOT))) {
                conflicts.add(bedNo);
            }
        }
        if (!conflicts.isEmpty()) {
            throw conflict("INPATIENT_BED_BATCH_CONFLICT",
                    "保存失败，本批床位均未创建。床号冲突：" + String.join("、", conflicts));
        }

        List<Long> createdIds = new ArrayList<>(count);
        for (int i = 0; i < plannedNos.size(); i++) {
            String bedNo = plannedNos.get(i);
            ServiceLocation bedLocation = locations.save(new ServiceLocation(
                    context.tenantId(), context.organizationId(), ward.departmentId(), room.id(),
                    generateLocationCode("BED"), bedNo, "BED", baseSort + (i + 1) * 10,
                    "ACTIVE", validFrom, input.validTo(), actorId));
            bedProfiles.save(new InpatientBedProfile(
                    bedLocation.id(), context.tenantId(), bedType, genderRestriction,
                    nursingGroupCode, input.responsibleNurseId(), chargeCatalogItemId, actorId));
            createdIds.add(bedLocation.id());
        }
        locations.flush();
        bedProfiles.flush();
        WardBedDirectoryView dir = loadDirectory(context);
        Set<Long> createdSet = Set.copyOf(createdIds);
        List<BedArchiveView> createdViews = dir.wards().stream()
                .flatMap(w -> w.beds().stream())
                .filter(b -> createdSet.contains(b.id()))
                .toList();
        return new BatchCreateBedsResultView(createdViews.size(), createdViews);
    }

    /** 供入院登记/转床/维护共用的按病区根排序加锁协议，避免死锁。 */
    public Map<Long, ServiceLocation> lockWards(ExecutionContext context, Collection<Long> wardIds) {
        TreeSet<Long> ordered = wardIds.stream().filter(Objects::nonNull).collect(Collectors.toCollection(TreeSet::new));
        Map<Long, ServiceLocation> locked = new LinkedHashMap<>();
        for (Long wardId : ordered) {
            ServiceLocation ward = locations.findLocked(wardId, context.tenantId())
                    .orElseThrow(() -> notFound("INPATIENT_WARD_NOT_FOUND", "病区不存在"));
            if (!context.organizationId().equals(ward.organizationId()) || !"WARD".equals(ward.locationType())) {
                throw badRequest("INPATIENT_WARD_INVALID", "病区位置不属于当前机构或类型不正确");
            }
            locked.put(wardId, ward);
        }
        return locked;
    }

    public ServiceLocation lockWard(ExecutionContext context, Long wardId) {
        if (wardId == null) throw badRequest("INPATIENT_WARD_REQUIRED", "请选择所属病区");
        return lockWards(context, List.of(wardId)).get(wardId);
    }

    private WardArchiveView requireWardArchive(ExecutionContext context, Long wardId) {
        return loadDirectory(context).wards().stream()
                .filter(w -> wardId.equals(w.id()))
                .findFirst()
                .orElseThrow(() -> notFound("INPATIENT_WARD_NOT_FOUND", "病区不存在"));
    }

    private RoomArchiveView requireRoomArchive(ExecutionContext context, Long roomId) {
        return loadDirectory(context).wards().stream()
                .flatMap(w -> w.rooms().stream())
                .filter(r -> roomId.equals(r.id()))
                .findFirst()
                .orElseThrow(() -> notFound("INPATIENT_ROOM_NOT_FOUND", "病房不存在"));
    }

    private BedArchiveView requireBedArchive(ExecutionContext context, Long bedId) {
        return loadDirectory(context).wards().stream()
                .flatMap(w -> w.beds().stream())
                .filter(b -> bedId.equals(b.id()))
                .findFirst()
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位不存在"));
    }

    private WardBedDirectoryView loadDirectory(ExecutionContext context) {
        LocalDate today = BusinessTime.today();
        List<ServiceLocation> allLocations = locations
                .findByTenantIdAndOrganizationIdAndLocationTypeInOrderBySortOrderAscCodeAsc(
                        context.tenantId(), context.organizationId(), LOCATION_TYPES);
        List<ServiceLocation> wards = new ArrayList<>();
        Map<Long, List<ServiceLocation>> roomsByWard = new LinkedHashMap<>();
        Map<Long, List<ServiceLocation>> bedsByRoom = new LinkedHashMap<>();
        List<Long> roomIds = new ArrayList<>();
        List<Long> bedIds = new ArrayList<>();
        for (ServiceLocation loc : allLocations) {
            switch (loc.locationType()) {
                case "WARD" -> wards.add(loc);
                case "ROOM" -> {
                    roomsByWard.computeIfAbsent(loc.parentId(), ignored -> new ArrayList<>()).add(loc);
                    roomIds.add(loc.id());
                }
                case "BED" -> {
                    bedsByRoom.computeIfAbsent(loc.parentId(), ignored -> new ArrayList<>()).add(loc);
                    bedIds.add(loc.id());
                }
                default -> {
                }
            }
        }

        Map<Long, InpatientRoomProfile> roomProfileById = roomIds.isEmpty() ? Map.of()
                : roomProfiles.findByTenantIdAndRoomLocationIdIn(context.tenantId(), roomIds).stream()
                        .collect(Collectors.toMap(InpatientRoomProfile::roomLocationId, Function.identity()));
        Map<Long, InpatientBedProfile> bedProfileById = bedIds.isEmpty() ? Map.of()
                : bedProfiles.findByTenantIdAndBedLocationIdIn(context.tenantId(), bedIds).stream()
                        .collect(Collectors.toMap(InpatientBedProfile::bedLocationId, Function.identity()));
        Map<Long, InpatientBedOccupancy> occupancyByBed = bedIds.isEmpty() ? Map.of()
                : occupancies.findByTenantIdAndBedLocationIdIn(context.tenantId(), bedIds).stream()
                        .collect(Collectors.toMap(InpatientBedOccupancy::bedLocationId, Function.identity()));

        Map<Long, ResidentSnapshot> residentById = occupancyByBed.isEmpty() ? Map.of()
                : residents.requireSnapshots(context.tenantId(),
                        occupancyByBed.values().stream().map(InpatientBedOccupancy::residentId).distinct().toList());

        Map<Long, DepartmentView> deptById = new LinkedHashMap<>();
        for (DepartmentView dept : organizations.listDepartments(context.tenantId(), context.organizationId())) {
            deptById.putIfAbsent(dept.id(), dept);
        }
        Map<Long, List<InpatientWardDepartment>> linksByWard = wardDepartments
                .findByTenantIdAndOrganizationId(context.tenantId(), context.organizationId()).stream()
                .collect(Collectors.groupingBy(InpatientWardDepartment::wardId, LinkedHashMap::new, Collectors.toList()));
        Map<Long, Map<Long, Long>> inpatientCountByWardDept = activeInpatientCounts(context);

        Map<Long, Long> chargeCatalogPackageMap = new LinkedHashMap<>();
        for (InpatientBedProfile prof : bedProfileById.values()) {
            if (prof.chargeCatalogItemId() != null) {
                chargeCatalogPackageMap.putIfAbsent(prof.chargeCatalogItemId(), null);
            }
        }
        Map<Long, CatalogOperationalSnapshot> pricingByItem = chargeCatalogPackageMap.isEmpty() ? Map.of()
                : catalog.resolveAll(context.tenantId(), context.organizationId(), "SALE", chargeCatalogPackageMap, today);

        Set<Long> nurseIds = bedProfileById.values().stream()
                .map(InpatientBedProfile::responsibleNurseId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<Long, String> staffNameById = nurseIds.isEmpty() ? Map.of()
                : organizations.listStaff(context.tenantId()).stream()
                        .filter(staff -> nurseIds.contains(staff.id()))
                        .collect(Collectors.toMap(StaffView::id, StaffView::fullName, (a, b) -> a));

        List<WardArchiveView> wardViews = new ArrayList<>(wards.size());
        for (ServiceLocation ward : wards) {
            DepartmentView nursingDept = ward.departmentId() == null ? null : deptById.get(ward.departmentId());
            Map<Long, Long> wardDeptCounts = inpatientCountByWardDept.getOrDefault(ward.id(), Map.of());
            List<WardDepartmentLinkView> clinicalLinks = linksByWard.getOrDefault(ward.id(), List.of()).stream()
                    .map(link -> {
                        DepartmentView dept = deptById.get(link.departmentId());
                        return new WardDepartmentLinkView(
                                link.departmentId(),
                                dept == null ? "" : dept.code(),
                                dept == null ? "未知科室" : dept.name(),
                                wardDeptCounts.getOrDefault(link.departmentId(), 0L));
                    })
                    .sorted(Comparator.comparing(WardDepartmentLinkView::departmentName))
                    .toList();

            List<ServiceLocation> wardRooms = roomsByWard.getOrDefault(ward.id(), List.of());
            List<RoomArchiveView> roomViews = new ArrayList<>(wardRooms.size());
            List<BedArchiveView> wardBedViews = new ArrayList<>();
            int wardOccupiedCount = 0;

            for (ServiceLocation room : wardRooms) {
                InpatientRoomProfile roomProfile = roomProfileById.get(room.id());
                List<ServiceLocation> roomBeds = bedsByRoom.getOrDefault(room.id(), List.of());
                int roomOccupiedCount = 0;

                for (ServiceLocation bed : roomBeds) {
                    InpatientBedProfile bedProfile = bedProfileById.get(bed.id());
                    if (bedProfile == null) continue;
                    InpatientBedOccupancy occ = occupancyByBed.get(bed.id());
                    if (occ != null) roomOccupiedCount++;
                    ResidentSnapshot resident = occ == null ? null : residentById.get(occ.residentId());
                    CatalogOperationalSnapshot pricing = bedProfile.chargeCatalogItemId() == null
                            ? null : pricingByItem.get(bedProfile.chargeCatalogItemId());
                    boolean chargeValid = isPricingValid(pricing);
                    String chargeName = pricing != null && pricing.item() != null ? pricing.item().name() : null;
                    BigDecimal chargePrice = chargeValid ? pricing.price().price() : null;
                    String chargeCurrency = chargeValid ? pricing.price().currencyCode() : null;
                    String displayStatus = occ != null ? "OCCUPIED" : bedProfile.operationalStatus();
                    String nurseName = bedProfile.responsibleNurseId() == null
                            ? null : staffNameById.get(bedProfile.responsibleNurseId());

                    wardBedViews.add(new BedArchiveView(
                            bed.id(), bed.revision(), bedProfile.revision(),
                            ward.id(), ward.name(), room.id(), room.name(),
                            bed.code(), bed.name(),
                            bedProfile.bedType(), bedProfile.genderRestriction(),
                            bedProfile.operationalStatus(), displayStatus, bed.status(),
                            bedProfile.nursingGroupCode(),
                            bedProfile.responsibleNurseId(), nurseName,
                            bedProfile.chargeCatalogItemId(), chargeName, chargePrice, chargeCurrency, chargeValid,
                            bed.sortOrder(), bed.validFrom(), bed.validTo(),
                            occ != null,
                            occ == null ? null : occ.episodeId(),
                            occ == null ? null : occ.residentId(),
                            resident == null ? null : resident.fullName(),
                            occ == null ? null : occ.startedAt()));
                }
                wardOccupiedCount += roomOccupiedCount;
                roomViews.add(new RoomArchiveView(
                        room.id(), room.revision(),
                        roomProfile == null ? 0L : roomProfile.revision(),
                        ward.id(), room.code(), room.name(),
                        roomProfile == null ? "ORDINARY" : roomProfile.roomType(),
                        roomProfile == null ? "ANY" : roomProfile.genderRestriction(),
                        room.sortOrder(), room.status(), room.validFrom(), room.validTo(),
                        roomBeds.size(), roomOccupiedCount));
            }
            wardViews.add(new WardArchiveView(
                    ward.id(), ward.revision(), ward.code(), ward.name(),
                    ward.departmentId(), nursingDept == null ? null : nursingDept.name(),
                    clinicalLinks, ward.sortOrder(), ward.status(), ward.validFrom(), ward.validTo(),
                    roomViews.size(), wardBedViews.size(), wardOccupiedCount,
                    roomViews, wardBedViews));
        }
        return new WardBedDirectoryView(wardViews);
    }

    private List<Long> applyWardClinicalDepartments(ExecutionContext context, ServiceLocation ward,
                                                    Collection<Long> requestedIds, Long actorId) {
        List<Long> targetIds = validateClinicalDepartments(context, requestedIds);
        List<InpatientWardDepartment> existing = wardDepartments.findByTenantIdAndWardId(context.tenantId(), ward.id());
        Set<Long> existingIds = existing.stream().map(InpatientWardDepartment::departmentId)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Set<Long> targetSet = new LinkedHashSet<>(targetIds);

        List<Long> removedIds = existingIds.stream().filter(id -> !targetSet.contains(id)).toList();
        if (!removedIds.isEmpty()) {
            Map<Long, Long> wardCounts = activeInpatientCounts(context).getOrDefault(ward.id(), Map.of());
            for (Long removedId : removedIds) {
                long count = wardCounts.getOrDefault(removedId, 0L);
                if (count > 0) {
                    DepartmentView dept = organizations.requireDepartment(
                            context.tenantId(), context.organizationId(), removedId);
                    throw conflict("INPATIENT_WARD_DEPT_HAS_INPATIENTS",
                            "无法解除" + ward.name() + "与" + dept.name() + "的关联：该病区仍有 "
                                    + count + " 名" + dept.name() + "在院患者");
                }
            }
            wardDepartments.deleteByTenantIdAndWardIdAndDepartmentIdIn(context.tenantId(), ward.id(), removedIds);
        }
        for (Long targetId : targetIds) {
            if (!existingIds.contains(targetId)) {
                wardDepartments.save(new InpatientWardDepartment(
                        context.tenantId(), context.organizationId(), ward.id(), targetId, actorId));
            }
        }
        return targetIds;
    }

    private Map<Long, Map<Long, Long>> activeInpatientCounts(ExecutionContext context) {
        Map<Long, Map<Long, Long>> result = new HashMap<>();
        for (Object[] row : episodeDetails.countActiveInpatientsByWardAndDepartment(
                context.tenantId(), context.organizationId(), ACTIVE_EPISODE_STATUSES)) {
            Long wardId = (Long) row[0];
            Long deptId = (Long) row[1];
            Long count = (Long) row[2];
            if (wardId != null && deptId != null && count != null) {
                result.computeIfAbsent(wardId, ignored -> new HashMap<>()).put(deptId, count);
            }
        }
        return result;
    }

    private List<Long> validateClinicalDepartments(ExecutionContext context, Collection<Long> departmentIds) {
        if (departmentIds == null || departmentIds.isEmpty()) return List.of();
        LocalDate today = BusinessTime.today();
        List<Long> deduped = departmentIds.stream().filter(Objects::nonNull).distinct().toList();
        for (Long departmentId : deduped) {
            DepartmentView dept = organizations.requireDepartment(
                    context.tenantId(), context.organizationId(), departmentId);
            if (!"CLINICAL".equals(dept.sdDepartmentProperty()) || !DepartmentBusinessPolicy.active(dept, today)) {
                throw badRequest("INPATIENT_WARD_CLINICAL_DEPT_INVALID",
                        "病区关联科室必须是本机构已启用的临床科室：" + dept.name());
            }
        }
        return deduped;
    }

    private DepartmentView requireNursingDepartment(ExecutionContext context, Long departmentId) {
        if (departmentId == null) {
            throw badRequest("INPATIENT_NURSING_UNIT_REQUIRED", "请选择护理单元");
        }
        DepartmentView department = organizations.requireDepartment(
                context.tenantId(), context.organizationId(), departmentId);
        if (!"NURSING".equals(department.sdDepartmentProperty()) || !"ACTIVE".equals(department.sdOrgStatus())) {
            throw badRequest("INPATIENT_NURSING_UNIT_REQUIRED", "护理单元必须是本机构已启用的护理科室");
        }
        return department;
    }

    private void ensureWardHasNoOccupiedBeds(ExecutionContext context, ServiceLocation ward) {
        ensureWardHasNoOccupiedBeds(context, ward, "停用病区");
    }

    private void ensureWardHasNoOccupiedBeds(ExecutionContext context, ServiceLocation ward, String actionLabel) {
        List<String> occupiedBedNos = findOccupiedBedNames(context.tenantId(), locations, occupancies, List.of(ward.id()));
        if (!occupiedBedNos.isEmpty()) {
            throw conflict("INPATIENT_WARD_HAS_OCCUPIED_BEDS",
                    "无法" + actionLabel + " " + ward.name() + "：其下仍有患者占用中的床位（" + String.join("、", occupiedBedNos) + "）");
        }
    }

    private void cascadeDepartmentToChildren(Long tenantId, Long wardId, Long departmentId, Long actorId) {
        List<ServiceLocation> rooms = locations.findByTenantIdAndParentIdAndLocationTypeOrderBySortOrderAscCodeAsc(
                tenantId, wardId, "ROOM");
        if (rooms.isEmpty()) return;
        for (ServiceLocation room : rooms) {
            room.updateArchive(departmentId, room.parentId(), room.code(), room.name(), room.sortOrder(),
                    room.status(), room.validFrom(), room.validTo(), room.revision(), actorId);
            locations.saveAndFlush(room);
        }
        List<ServiceLocation> beds = locations.findByTenantIdAndParentIdInAndLocationTypeOrderBySortOrderAscCodeAsc(
                tenantId, rooms.stream().map(ServiceLocation::id).toList(), "BED");
        for (ServiceLocation bed : beds) {
            bed.updateArchive(departmentId, bed.parentId(), bed.code(), bed.name(), bed.sortOrder(),
                    bed.status(), bed.validFrom(), bed.validTo(), bed.revision(), actorId);
            locations.saveAndFlush(bed);
        }
    }

    static List<String> findOccupiedBedNames(Long tenantId, ServiceLocationRepository locations,
                                             InpatientBedOccupancyRepository occupancies, Collection<Long> wardIds) {
        if (wardIds == null || wardIds.isEmpty()) return List.of();
        List<ServiceLocation> rooms = locations.findByTenantIdAndParentIdInAndLocationTypeOrderBySortOrderAscCodeAsc(
                tenantId, wardIds, "ROOM");
        if (rooms.isEmpty()) return List.of();
        List<ServiceLocation> beds = locations.findByTenantIdAndParentIdInAndLocationTypeOrderBySortOrderAscCodeAsc(
                tenantId, rooms.stream().map(ServiceLocation::id).toList(), "BED");
        if (beds.isEmpty()) return List.of();
        Map<Long, ServiceLocation> bedsById = beds.stream()
                .collect(Collectors.toMap(ServiceLocation::id, Function.identity(), (a, b) -> a, LinkedHashMap::new));
        return occupancies.findByTenantIdAndBedLocationIdIn(tenantId, bedsById.keySet()).stream()
                .map(occ -> bedsById.get(occ.bedLocationId()))
                .filter(Objects::nonNull)
                .map(ServiceLocation::name)
                .sorted(InpatientWardBoardService::compareNatural)
                .toList();
    }

    private void ensureRoomHasNoOccupiedBeds(ExecutionContext context, ServiceLocation room) {
        List<ServiceLocation> beds = locations.findByTenantIdAndParentIdAndLocationTypeOrderBySortOrderAscCodeAsc(
                context.tenantId(), room.id(), "BED");
        if (beds.isEmpty()) return;
        Map<Long, ServiceLocation> bedsById = beds.stream()
                .collect(Collectors.toMap(ServiceLocation::id, Function.identity(), (a, b) -> a, LinkedHashMap::new));
        List<String> occupiedBedNos = occupiedBedNames(context.tenantId(), bedsById);
        if (!occupiedBedNos.isEmpty()) {
            throw conflict("INPATIENT_ROOM_HAS_OCCUPIED_BEDS",
                    "无法停用病房 " + room.name() + "：其下仍有患者占用中的床位（" + String.join("、", occupiedBedNos) + "）");
        }
    }

    private List<String> occupiedBedNames(Long tenantId, Map<Long, ServiceLocation> bedsById) {
        return occupancies.findByTenantIdAndBedLocationIdIn(tenantId, bedsById.keySet()).stream()
                .map(occ -> bedsById.get(occ.bedLocationId()))
                .filter(Objects::nonNull)
                .map(ServiceLocation::name)
                .sorted(InpatientWardBoardService::compareNatural)
                .toList();
    }

    private ServiceLocation requireRoom(ExecutionContext context, Long roomId) {
        if (roomId == null) throw badRequest("INPATIENT_ROOM_REQUIRED", "请选择所属病房");
        ServiceLocation room = locations.findByIdAndTenantId(roomId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_ROOM_NOT_FOUND", "病房不存在"));
        if (!context.organizationId().equals(room.organizationId()) || !"ROOM".equals(room.locationType())) {
            throw badRequest("INPATIENT_ROOM_INVALID", "所属位置不是当前机构的有效病房");
        }
        return room;
    }

    private ServiceLocation requireBedLocation(ExecutionContext context, Long bedId) {
        ServiceLocation bed = locations.findByIdAndTenantId(bedId, context.tenantId())
                .orElseThrow(() -> notFound("INPATIENT_BED_NOT_FOUND", "床位不存在"));
        if (!context.organizationId().equals(bed.organizationId()) || !"BED".equals(bed.locationType())) {
            throw forbidden("INPATIENT_BED_SCOPE_DENIED", "床位不属于当前机构或位置类型不正确");
        }
        return bed;
    }

    private void ensureRoomNameUniqueInWard(ExecutionContext context, Long wardId, String roomNo, Long excludeId) {
        boolean duplicate = locations.findByTenantIdAndParentIdAndLocationTypeOrderBySortOrderAscCodeAsc(
                        context.tenantId(), wardId, "ROOM").stream()
                .filter(room -> !Objects.equals(room.id(), excludeId))
                .anyMatch(room -> room.name().trim().equalsIgnoreCase(roomNo));
        if (duplicate) {
            throw conflict("INPATIENT_ROOM_NAME_DUPLICATE", "同一病区内房间号不能重复：" + roomNo);
        }
    }

    private void ensureBedNoUniqueInRoom(ExecutionContext context, Long roomId, String bedNo, Long excludeId) {
        boolean duplicate = locations.findByTenantIdAndParentIdAndLocationTypeOrderBySortOrderAscCodeAsc(
                        context.tenantId(), roomId, "BED").stream()
                .filter(bed -> !Objects.equals(bed.id(), excludeId))
                .anyMatch(bed -> bed.name().trim().equalsIgnoreCase(bedNo));
        if (duplicate) {
            throw conflict("INPATIENT_BED_NO_DUPLICATE", "同一病房内床号不能重复：" + bedNo);
        }
    }

    private Long validateBedChargeCatalogItem(ExecutionContext context, Long catalogItemId, boolean requireActivePrice) {
        if (catalogItemId == null) {
            throw badRequest("INPATIENT_BED_CHARGE_ITEM_REQUIRED", "床位必须绑定收费目录中的床位费项目");
        }
        CatalogOperationalSnapshot pricing = catalog.resolve(
                context.tenantId(), catalogItemId, context.organizationId(), null, "SALE", BusinessTime.today());
        if (pricing == null || pricing.item() == null) {
            throw badRequest("INPATIENT_BED_CHARGE_ITEM_INACTIVE", "所选床位费收费项目不存在");
        }
        if (!requireActivePrice) {
            return catalogItemId;
        }
        if (!"SERVICE".equals(pricing.item().itemType())
                || !pricing.item().chargeable()
                || !"ACTIVE".equals(pricing.item().status())
                || pricing.adoption() == null
                || !pricing.adoption().chargeable()
                || !"ACTIVE".equals(pricing.adoption().sdStatus())) {
            throw badRequest("INPATIENT_BED_CHARGE_ITEM_INACTIVE",
                    "所选床位费收费项目已停用或未在当前机构启用收费");
        }
        if (pricing.price() == null
                || !"ACTIVE".equals(pricing.price().sdStatus())
                || pricing.price().price() == null
                || pricing.price().price().signum() < 0) {
            throw badRequest("INPATIENT_BED_CHARGE_PRICE_MISSING",
                    "所选床位费收费项目缺少有效价格，请先在收费目录维护价格");
        }
        return catalogItemId;
    }

    private static boolean isPricingValid(CatalogOperationalSnapshot pricing) {
        return pricing != null && pricing.item() != null
                && pricing.item().chargeable()
                && "ACTIVE".equals(pricing.item().status())
                && pricing.adoption() != null
                && pricing.adoption().chargeable()
                && "ACTIVE".equals(pricing.adoption().sdStatus())
                && pricing.price() != null
                && "ACTIVE".equals(pricing.price().sdStatus())
                && pricing.price().price() != null
                && pricing.price().price().signum() >= 0;
    }

    private String validateNursingGroup(Long tenantId, String nursingGroupCode) {
        String normalized = Strings.trimToNull(nursingGroupCode);
        if (normalized == null) return null;
        boolean exists = dictionaries.resolveActiveItems(tenantId, NURSING_GROUP_DICTIONARY).stream()
                .anyMatch(item -> normalized.equals(item.code()));
        if (!exists) {
            throw badRequest("INPATIENT_BED_NURSING_GROUP_INVALID", "请选择有效的护理组");
        }
        return normalized;
    }

    private void validateResponsibleNurse(ExecutionContext context, Long responsibleNurseId) {
        if (responsibleNurseId == null) return;
        LocalDate today = BusinessTime.today();
        StaffDetailView staff = organizations.requireStaff(context.tenantId(), responsibleNurseId);
        if (!"ACTIVE".equals(staff.practitioner().sdPersonnelStatus())) {
            throw badRequest("INPATIENT_BED_NURSE_INVALID", "默认责任护士账号或人员已停用");
        }
        boolean activeEmployment = staff.employments().stream().anyMatch(emp ->
                context.organizationId().equals(emp.organizationId())
                        && "ACTIVE".equals(emp.sdPersonnelStatus())
                        && (emp.hireDate() == null || !emp.hireDate().isAfter(today))
                        && (emp.leaveDate() == null || !emp.leaveDate().isBefore(today)));
        if (!activeEmployment) {
            throw badRequest("INPATIENT_BED_NURSE_INVALID", "默认责任护士必须在当前机构在职");
        }
        Map<Long, String> deptPropertyById = organizations.listDepartments(context.tenantId(), context.organizationId())
                .stream()
                .collect(Collectors.toMap(DepartmentView::id, DepartmentView::sdDepartmentProperty, (a, b) -> a));
        var activeOrgAssignments = staff.assignments().stream()
                .filter(a -> context.organizationId().equals(a.organizationId())
                        && "ACTIVE".equals(a.sdPersonnelStatus())
                        && (a.validFrom() == null || !a.validFrom().isAfter(today))
                        && (a.validTo() == null || !a.validTo().isBefore(today)))
                .toList();
        if (activeOrgAssignments.isEmpty()) {
            throw badRequest("INPATIENT_BED_NURSE_INVALID", "默认责任护士必须在当前机构存在有效任职");
        }
        boolean nursingRole = activeOrgAssignments.stream().anyMatch(a ->
                "NURSING".equals(a.sdPositionType())
                        || "NURSING".equals(deptPropertyById.get(a.departmentId())));
        if (!nursingRole) {
            String category = qualifications.qualification(context.tenantId(), responsibleNurseId).sdPracticeCategory();
            if (!"NURSE".equals(category)) {
                throw badRequest("INPATIENT_BED_NURSE_INVALID", "默认责任护士必须具备护理岗位任职或护士执业资质");
            }
        }
    }

    private List<ResponsibleNurseOptionView> resolveNurseOptions(
            ExecutionContext context, List<DepartmentView> departments, LocalDate today) {
        Map<Long, ResponsibleNurseOptionView> options = new LinkedHashMap<>();
        for (PositionStaffRef ref : organizations.activeStaffByPositionType(
                context.tenantId(), context.organizationId(), "NURSING", today)) {
            options.putIfAbsent(ref.practitionerId(),
                    new ResponsibleNurseOptionView(ref.practitionerId(), ref.practitionerName(), ref.positionName()));
        }
        Set<Long> nursingDeptIds = departments.stream()
                .filter(dept -> "NURSING".equals(dept.sdDepartmentProperty()) && "ACTIVE".equals(dept.sdOrgStatus()))
                .map(DepartmentView::id)
                .collect(Collectors.toSet());
        for (StaffView staff : organizations.listStaff(context.tenantId())) {
            if (!"ACTIVE".equals(staff.sdPersonnelStatus()) || options.containsKey(staff.id())) continue;
            StaffDetailView detail = organizations.requireStaff(context.tenantId(), staff.id());
            boolean activeEmployment = detail.employments().stream().anyMatch(emp ->
                    context.organizationId().equals(emp.organizationId())
                            && "ACTIVE".equals(emp.sdPersonnelStatus())
                            && (emp.hireDate() == null || !emp.hireDate().isAfter(today))
                            && (emp.leaveDate() == null || !emp.leaveDate().isBefore(today)));
            if (!activeEmployment) continue;
            var activeOrgAssignments = detail.assignments().stream()
                    .filter(a -> context.organizationId().equals(a.organizationId())
                            && "ACTIVE".equals(a.sdPersonnelStatus())
                            && (a.validFrom() == null || !a.validFrom().isAfter(today))
                            && (a.validTo() == null || !a.validTo().isBefore(today)))
                    .toList();
            if (activeOrgAssignments.isEmpty()) continue;
            boolean inNursingDept = activeOrgAssignments.stream().anyMatch(a -> nursingDeptIds.contains(a.departmentId()));
            boolean isNurseQual = "NURSE".equals(
                    qualifications.qualification(context.tenantId(), staff.id()).sdPracticeCategory());
            if (inNursingDept || isNurseQual) {
                options.putIfAbsent(staff.id(), new ResponsibleNurseOptionView(
                        staff.id(), staff.fullName(), activeOrgAssignments.getFirst().positionName()));
            }
        }
        return List.copyOf(options.values());
    }

    private static BedChargeItemOptionView toChargeItemOption(ServiceView view) {
        PriceView salePrice = view.prices().stream()
                .filter(p -> "SALE".equals(p.sdPriceType()) && "ACTIVE".equals(p.sdStatus())
                        && p.price() != null && p.price().signum() >= 0)
                .findFirst()
                .orElse(null);
        if (salePrice == null) return null;
        String displayName = view.organizationAdoption() != null && Strings.trimToNull(view.organizationAdoption().localName()) != null
                ? view.organizationAdoption().localName().trim()
                : view.name();
        return new BedChargeItemOptionView(
                view.id(), displayName, view.unitCode(), salePrice.price(), salePrice.currencyCode());
    }

    private static String generateLocationCode(String prefix) {
        return prefix + "-" + GlobalIds.next();
    }

    private ExecutionContext requireManageContext() {
        ExecutionContext context = contextProvider.requireCurrent();
        if (context.organizationId() == null) {
            throw badRequest("WORK_CONTEXT_REQUIRED", "请先选择医疗机构工作上下文");
        }
        organizations.requireOrganization(context.tenantId(), context.organizationId());
        if (!context.hasAuthority(MANAGE_AUTHORITY) && !context.hasAuthority("ROLE_ADMIN")) {
            throw forbidden("INPATIENT_BED_ARCHIVE_DENIED", "当前账号无病区床位档案维护权限");
        }
        return context;
    }

    private static Long requireActor(ExecutionContext context) {
        if (context.subjectId() == null) throw forbidden("ACTOR_REQUIRED", "当前操作人身份不可用");
        return context.subjectId();
    }

    private static String requireCode(String value, String code, String message) {
        String trimmed = Strings.trimToNull(value);
        if (trimmed == null) throw badRequest(code, message);
        return trimmed;
    }

    private static String requireName(String value, String code, String message) {
        String trimmed = Strings.trimToNull(value);
        if (trimmed == null) throw badRequest(code, message);
        return trimmed;
    }

    private static String normalizeStatus(String status) {
        String normalized = Strings.trimToNull(status);
        if (normalized == null) return "ACTIVE";
        String upper = normalized.toUpperCase(Locale.ROOT);
        if (!ARCHIVE_STATUSES.contains(upper)) {
            throw badRequest("INPATIENT_LOCATION_STATUS_INVALID", "档案状态不合法");
        }
        return upper;
    }

    private static String normalizeRoomType(String roomType) {
        String normalized = Strings.trimToNull(roomType);
        String upper = normalized == null ? "ORDINARY" : normalized.toUpperCase(Locale.ROOT);
        if (!ROOM_TYPES.contains(upper)) {
            throw badRequest("INPATIENT_ROOM_TYPE_INVALID", "病房类型不合法");
        }
        return upper;
    }

    private static String normalizeBedType(String bedType) {
        String normalized = Strings.trimToNull(bedType);
        String upper = normalized == null ? "PHYSICAL" : normalized.toUpperCase(Locale.ROOT);
        if (!BED_TYPES.contains(upper)) {
            throw badRequest("INPATIENT_BED_TYPE_INVALID", "床位类型不合法");
        }
        return upper;
    }

    private static String normalizeGenderRestriction(String restriction) {
        String normalized = Strings.trimToNull(restriction);
        String upper = normalized == null ? "ANY" : normalized.toUpperCase(Locale.ROOT);
        if (!GENDER_RESTRICTIONS.contains(upper)) {
            throw badRequest("INPATIENT_GENDER_RESTRICTION_INVALID", "性别限制取值不合法");
        }
        return upper;
    }

    private static void validatePeriod(LocalDate validFrom, LocalDate validTo) {
        if (validTo != null && validTo.isBefore(validFrom)) {
            throw badRequest("INPATIENT_LOCATION_PERIOD_INVALID", "有效结束日期不能早于开始日期");
        }
    }

    private static int validateSortOrder(Integer sortOrder) {
        int value = sortOrder == null ? 10 : sortOrder;
        if (value < 0) throw badRequest("INPATIENT_LOCATION_SORT_INVALID", "排序序号不能为负数");
        return value;
    }

    public record SaveWardCommand(
            String code, String name, Long nursingDepartmentId, List<Long> clinicalDepartmentIds,
            Integer sortOrder, String status, LocalDate validFrom, LocalDate validTo) {
    }

    public record UpdateWardCommand(
            long expectedRevision, String code, String name, Long nursingDepartmentId,
            List<Long> clinicalDepartmentIds, Integer sortOrder, String status,
            LocalDate validFrom, LocalDate validTo) {
    }

    public record CreateRoomCommand(
            Long wardId, String roomNo, String roomType, String genderRestriction,
            Integer sortOrder, String status, LocalDate validFrom, LocalDate validTo) {
    }

    public record UpdateRoomCommand(
            long expectedLocationRevision, long expectedProfileRevision, Long wardId, String roomNo,
            String roomType, String genderRestriction, Integer sortOrder, String status,
            LocalDate validFrom, LocalDate validTo) {
    }

    public record CreateBedCommand(
            Long roomId, String bedNo, String bedType, String genderRestriction,
            Long chargeCatalogItemId, Long responsibleNurseId, String nursingGroupCode,
            Integer sortOrder, String status, LocalDate validFrom, LocalDate validTo) {
    }

    public record UpdateBedCommand(
            long expectedLocationRevision, long expectedProfileRevision, Long roomId, String bedNo,
            String bedType, String genderRestriction, Long chargeCatalogItemId,
            Long responsibleNurseId, String nursingGroupCode, Integer sortOrder,
            String status, LocalDate validFrom, LocalDate validTo) {
    }

    public record BatchCreateBedsCommand(
            Long roomId, String prefix, int startNo, int endNo, Integer padWidth,
            String bedType, String genderRestriction, Long chargeCatalogItemId,
            Long responsibleNurseId, String nursingGroupCode, LocalDate validFrom, LocalDate validTo) {
    }
}
