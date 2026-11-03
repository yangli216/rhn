package com.rhn.platform.security;

import com.rhn.platform.web.CorrelationIdFilter;
import com.rhn.platform.identityaccess.api.IdentityAccessDirectory;
import com.rhn.platform.identityaccess.api.WorkContextDirectory;
import com.rhn.shared.api.ApiError;
import com.rhn.shared.json.JsonCodec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.crypto.password.DelegatingPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.www.BasicAuthenticationFilter;
import org.springframework.http.HttpHeaders;
import org.springframework.security.authentication.BadCredentialsException;
import jakarta.servlet.DispatcherType;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;

@Configuration
@EnableMethodSecurity
public class SecurityConfig {

    @Bean
    WorkContextAuthorizationFilter workContextAuthorizationFilter(
            IdentityAccessDirectory identityAccessDirectory,
            WorkContextDirectory workContextDirectory,
            JsonCodec jsonCodec) {
        return new WorkContextAuthorizationFilter(identityAccessDirectory, workContextDirectory, jsonCodec);
    }

    @Bean
    ClientSessionRevocationFilter clientSessionRevocationFilter(
            SessionRevocationStore revocations, JsonCodec jsonCodec) {
        return new ClientSessionRevocationFilter(revocations, jsonCodec);
    }

    @Bean
    RefreshLoginAuthenticationFilter refreshLoginAuthenticationFilter(
            RefreshLoginSessionService refreshLoginSessionService,
            IdentityAccessDirectory identityAccessDirectory) {
        return new RefreshLoginAuthenticationFilter(refreshLoginSessionService, identityAccessDirectory);
    }

    @Bean
    SecondFactorFilter secondFactorFilter(SecondFactorPolicy policy, JsonCodec jsonCodec) {
        return new SecondFactorFilter(policy, jsonCodec);
    }

    @Bean
    FilterRegistrationBean<SecondFactorFilter> disableSecondFactorContainerRegistration(SecondFactorFilter filter) {
        FilterRegistrationBean<SecondFactorFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    FilterRegistrationBean<WorkContextAuthorizationFilter> disableContainerRegistration(
            WorkContextAuthorizationFilter filter) {
        FilterRegistrationBean<WorkContextAuthorizationFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    FilterRegistrationBean<ClientSessionRevocationFilter> disableClientSessionContainerRegistration(
            ClientSessionRevocationFilter filter) {
        FilterRegistrationBean<ClientSessionRevocationFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false); return registration;
    }

    @Bean
    FilterRegistrationBean<RefreshLoginAuthenticationFilter> disableRefreshLoginContainerRegistration(
            RefreshLoginAuthenticationFilter filter) {
        FilterRegistrationBean<RefreshLoginAuthenticationFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    FilterRegistrationBean<MaintenanceWriteFilter> disableMaintenanceContainerRegistration(MaintenanceWriteFilter filter) {
        FilterRegistrationBean<MaintenanceWriteFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, JsonCodec jsonCodec,
                                            WorkContextAuthorizationFilter workContextAuthorizationFilter,
                                            ClientSessionRevocationFilter clientSessionRevocationFilter,
                                            RefreshLoginAuthenticationFilter refreshLoginAuthenticationFilter,
                                            SecondFactorFilter secondFactorFilter,
                                            MaintenanceWriteFilter maintenanceWriteFilter) throws Exception {
        AuthenticationEntryPoint authenticationRequired = (request, response, exception) -> {
            Object correlationId = request.getAttribute(CorrelationIdFilter.ATTRIBUTE_NAME);
            response.setStatus(401);
            response.setContentType("application/json");
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            // A rejected Basic credential is a wrong username/password, not an expired session; say so explicitly.
            boolean invalidCredentials = exception instanceof BadCredentialsException
                    && request.getHeader(HttpHeaders.AUTHORIZATION) != null;
            response.getWriter().write(jsonCodec.write(new ApiError(
                    invalidCredentials ? "INVALID_CREDENTIALS" : "AUTHENTICATION_REQUIRED",
                    invalidCredentials ? "用户名或密码不正确，请核对后重试" : "登录信息已失效，请重新登录",
                    correlationId == null ? "" : correlationId.toString(), Instant.now(), List.of())));
        };
        return http
                .csrf(csrf -> csrf.disable())
                .cors(Customizer.withDefaults())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(authorize -> authorize
                        .dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR).permitAll()
                        .requestMatchers("/actuator/health/**", "/actuator/info", "/v3/api-docs/**", "/error").permitAll()
                        // CA login and its development stand-ins run before a session exists; the
                        // controllers decide whether a request is a login or a second factor.
                        .requestMatchers(SecondFactorFilter.CA_LOGIN_PATH + "**", "/api/crypto/dev-ca/public/**").permitAll()
                        .anyRequest().authenticated())
                .exceptionHandling(exceptions -> exceptions.authenticationEntryPoint(authenticationRequired))
                .httpBasic(basic -> basic.authenticationEntryPoint(authenticationRequired))
                .addFilterBefore(refreshLoginAuthenticationFilter, BasicAuthenticationFilter.class)
                .addFilterAfter(clientSessionRevocationFilter, BasicAuthenticationFilter.class)
                .addFilterAfter(secondFactorFilter, ClientSessionRevocationFilter.class)
                .addFilterAfter(workContextAuthorizationFilter, SecondFactorFilter.class)
                .addFilterAfter(maintenanceWriteFilter, WorkContextAuthorizationFilter.class)
                .build();
    }

    /**
     * Encodes with BCrypt at the configured cost (production default 10); other stored formats such as
     * {@code {noop}} still match through Spring's standard delegating encoder. Tests lower the cost because
     * every HTTP Basic request re-checks the password.
     */
    @Bean
    PasswordEncoder passwordEncoder(@Value("${rhn.security.password-bcrypt-strength:10}") int bcryptStrength) {
        var encoder = new DelegatingPasswordEncoder("bcrypt", Map.of("bcrypt", new BCryptPasswordEncoder(bcryptStrength)));
        encoder.setDefaultPasswordEncoderForMatches(PasswordEncoderFactories.createDelegatingPasswordEncoder());
        return encoder;
    }

    @Bean
    @ConditionalOnProperty(prefix = "rhn.security", name = "dev-user-enabled", havingValue = "true")
    UserDetailsService devUserDetailsService(
            @Value("${rhn.security.dev-username}") String username,
            @Value("${rhn.security.dev-password}") String password,
            PasswordEncoder encoder) {
        return new InMemoryUserDetailsManager(User.withUsername(username)
                .password(encoder.encode(password))
                .roles("CLINICIAN")
                .build());
    }
}
