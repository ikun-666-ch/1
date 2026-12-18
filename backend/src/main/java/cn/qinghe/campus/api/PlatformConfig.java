package cn.qinghe.campus.api;

import cn.qinghe.campus.storage.MinioStorage;
import java.util.Arrays;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration(proxyBeanMethods = false)
public class PlatformConfig implements WebMvcConfigurer {
    private final String[] origins;

    public PlatformConfig(@Value("${app.cors.allowed-origins:}") String configuredOrigins) {
        this.origins = Arrays.stream(configuredOrigins.split(",")).map(String::trim)
            .filter(value -> !value.isEmpty()).toArray(String[]::new);
        for (String origin : origins) {
            if (!origin.matches("https?://[A-Za-z0-9.-]+(?::[0-9]+)?")) {
                throw new IllegalArgumentException("跨域配置必须为明确的 HTTP(S) 来源");
            }
        }
    }

    @Override public void addCorsMappings(CorsRegistry registry) {
        if (origins.length > 0) {
            registry.addMapping("/api/**").allowedOrigins(origins)
                .allowedMethods("GET", "POST", "PUT", "DELETE", "PATCH")
                .allowedHeaders("Authorization", "Content-Type", "Idempotency-Key");
        }
    }

    @RestController
    public static class Status {
        private final StringRedisTemplate redis;
        private final MinioStorage storage;
        private final boolean redisEnabled;

        public Status(StringRedisTemplate redis, MinioStorage storage,
                      @Value("${app.cache-backend}") String backend) {
            this.redis = redis;
            this.storage = storage;
            this.redisEnabled = "redis".equals(backend);
        }

        @GetMapping("/api/admin/platform/status")
        public ApiResult<Map<String, String>> status() {
            return ApiResult.of(Map.of("redis", redisEnabled ? redisState() : "disabled",
                "minio", !storage.enabled() ? "disabled" : storage.reachable() ? "up" : "down"));
        }

        private String redisState() {
            try (var connection = redis.getRequiredConnectionFactory().getConnection()) {
                return "PONG".equals(connection.ping()) ? "up" : "down";
            } catch (org.springframework.dao.DataAccessException error) {
                return "down";
            }
        }
    }
}
