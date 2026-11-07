package com.rhn.billing.application;

import com.rhn.platform.configuration.api.ConfigurationDirectory;
import com.rhn.platform.configuration.api.ConfigurationValue;
import com.rhn.shared.context.ExecutionContext;
import org.springframework.stereotype.Service;

import java.util.Locale;

/**
 * 收费域机构级参数：财政电子票据默认区划编码、处方收费有效期。默认值与迁移 V1_131_9 中的参数定义一致。
 */
@Service
public class BillingPolicyParameters {
    public static final String FISCAL_AUTHORITY_KEY = "billing.fiscal.default-authority-code";
    public static final String PRESCRIPTION_VALIDITY_HOURS_KEY = "billing.prescription.validity-hours";
    public static final String DEFAULT_FISCAL_AUTHORITY = "360100";
    public static final int DEFAULT_PRESCRIPTION_VALIDITY_HOURS = 72;

    private final ConfigurationDirectory configuration;

    public BillingPolicyParameters(ConfigurationDirectory configuration) { this.configuration = configuration; }

    public String defaultFiscalAuthorityCode(ExecutionContext context, Long organizationId, Long departmentId) {
        ConfigurationValue configured = resolve(context, organizationId, departmentId, FISCAL_AUTHORITY_KEY);
        if (configured == null || configured.value() == null) return DEFAULT_FISCAL_AUTHORITY;
        String text = configured.value().isTextual() ? configured.value().asString() : configured.value().toString();
        text = text == null ? "" : text.replace("\"", "").trim().toUpperCase(Locale.ROOT);
        return text.isEmpty() ? DEFAULT_FISCAL_AUTHORITY : text;
    }

    public int prescriptionValidityHours(ExecutionContext context, Long organizationId, Long departmentId) {
        ConfigurationValue configured = resolve(context, organizationId, departmentId, PRESCRIPTION_VALIDITY_HOURS_KEY);
        if (configured == null || configured.value() == null) return DEFAULT_PRESCRIPTION_VALIDITY_HOURS;
        return Math.max(1, configured.value().asInt(DEFAULT_PRESCRIPTION_VALIDITY_HOURS));
    }

    private ConfigurationValue resolve(ExecutionContext context, Long organizationId, Long departmentId, String key) {
        return configuration.resolveCurrent(context.tenantId(), context.subjectId(), organizationId, departmentId, key);
    }
}
