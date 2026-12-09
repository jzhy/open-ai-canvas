package app

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
)

func decodeChannelModelCatalog(data []byte, target, apiFormat string) (channelModelsPayload, error) {
	var payload channelModelsPayload
	if err := json.Unmarshal(data, &payload); err != nil {
		return payload, WrapAppError(http.StatusBadGateway, "模型服务返回的不是有效 JSON", err)
	}
	endpoint, err := url.Parse(target)
	if err != nil || apiFormat != "openai" || endpoint.Scheme != "https" || !strings.EqualFold(endpoint.Host, "api.wavespeed.ai") || endpoint.Path != "/api/v3/models" {
		return payload, nil
	}
	// WaveSpeed uses HTTP-style application codes and a separate endpoint ID.
	// Limit this translation to its own catalog so other providers stay strict.
	if payload.Code == nil || *payload.Code != http.StatusOK {
		return payload, NewAppError(http.StatusBadGateway, "WaveSpeed 模型服务返回失败，请检查渠道配置")
	}
	var waveSpeed struct {
		Data []struct {
			ModelID string `json:"model_id"`
			Name    string `json:"name"`
		} `json:"data"`
	}
	if err := json.Unmarshal(data, &waveSpeed); err != nil {
		return payload, WrapAppError(http.StatusBadGateway, "模型服务返回的不是有效 JSON", err)
	}
	for index, item := range waveSpeed.Data {
		payload.Data[index].ID = strings.TrimSpace(item.ModelID)
		payload.Data[index].Name = ""
		payload.Data[index].DisplayName = strings.TrimSpace(item.Name)
	}
	code := 0
	payload.Code = &code
	return payload, nil
}
