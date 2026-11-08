package com.rhn;

import com.rhn.shared.time.BusinessTime;
import java.util.TimeZone;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class RhnApplication {
    public static void main(String[] args) {
        // 兜底：JVM 默认时区可能不是业务时区，统一为 Asia/Shanghai 避免隐式 now() 产生错误业务日期
        TimeZone.setDefault(TimeZone.getTimeZone(BusinessTime.ZONE));
        SpringApplication.run(RhnApplication.class, args);
    }
}
