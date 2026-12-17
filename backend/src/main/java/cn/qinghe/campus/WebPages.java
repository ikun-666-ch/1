package cn.qinghe.campus;

import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.web.servlet.config.annotation.ViewControllerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration(proxyBeanMethods = false)
class WebPages implements WebMvcConfigurer {
    @Override
    public void addViewControllers(ViewControllerRegistry registry) {
        registry.addViewController("/").setViewName("forward:/customer.html");
        registry.addViewController("/admin").setViewName("forward:/index.html");
        registry.addViewController("/rider").setViewName("forward:/rider.html");
        registry.addViewController("/files").setViewName("forward:/files.html");

        registry.addViewController("/cheak").setViewName("forward:/audit-viewer.html");

        for (String path : new String[] {"/admin", "/rider", "/cheak"}) {
            registry.addRedirectViewController(path + "/", path)
                .setStatusCode(HttpStatus.PERMANENT_REDIRECT)
                .setKeepQueryParams(true);
        }
    }
}
